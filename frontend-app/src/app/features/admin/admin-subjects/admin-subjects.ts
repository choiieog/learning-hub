import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AdminSubjectSummary, DocumentFile, DocumentSummary, PaginationMeta } from '../../../core/models';
import { AdminService } from '../../../core/services/admin.service';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { ToastService } from '../../../core/services/toast.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { fileExtension } from '../../../core/utils/format.util';
import { Avatar } from '../../../shared/components/avatar/avatar';
import { AddSubjectDialogService } from '../../../shared/ui/add-subject-dialog/add-subject-dialog.service';

/** Danh mục môn ít khi dài, nhưng vẫn chia trang để mục lục không kéo dài vô tận. */
const PAGE_SIZE = 12;
/** Popup một môn: 6 thẻ mỗi trang, giống danh sách duyệt bài. */
const SUBJECT_DOC_PAGE_SIZE = 6;
/** Chờ người dùng ngừng gõ rồi mới gọi API tìm kiếm. */
const SEARCH_DEBOUNCE_MS = 300;

type FileTypeFilter = '' | 'docx' | 'pptx' | 'pdf';

/**
 * Danh mục môn học (admin).
 *
 * Mục lục môn + tổng số tài liệu ở mọi trạng thái (kể cả chờ duyệt); form thêm môn
 * nằm trong popup dùng chung `AddSubjectDialogService` (mã được chuẩn hoá chữ hoa ở
 * backend). Xoá là xoá cứng và bị chặn khi môn còn tài liệu — backend trả 409 kèm số
 * tài liệu, UI cũng chỉ hiện nút xoá cho môn không còn tài liệu nào.
 *
 * Bấm vào thẻ môn mở popup liệt kê tài liệu ĐÃ DUYỆT của môn đó (tìm theo tên tài liệu
 * hoặc người đăng, lọc DOCX/PPTX/PDF). Bấm một thẻ tài liệu chuyển sang trang Duyệt tài
 * liệu ở tab Đã duyệt và chọn sẵn tài liệu trong panel xem trước.
 */
@Component({
  selector: 'app-admin-subjects',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, Avatar],
  templateUrl: './admin-subjects.html',
  styleUrl: './admin-subjects.css',
})
export class AdminSubjects implements OnInit {
  private readonly adminService = inject(AdminService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toasts = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly addSubjectDialog = inject(AddSubjectDialogService);

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly subjects = signal<AdminSubjectSummary[]>([]);
  protected readonly totalDocuments = computed(() =>
    this.subjects().reduce((total, subject) => total + subject.documentCount, 0),
  );
  protected readonly page = signal(1);

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.subjects().length / PAGE_SIZE)),
  );
  protected readonly pagedSubjects = computed(() => {
    const start = (this.page() - 1) * PAGE_SIZE;
    return this.subjects().slice(start, start + PAGE_SIZE);
  });
  protected readonly pages = computed(() => {
    const total = this.totalPages();
    const start = Math.max(1, Math.min(this.page() - 2, total - 4));
    const end = Math.min(total, start + 4);

    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  });

  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('addButton');
  protected readonly deleting = signal(false);

  /** Popup tài liệu của một môn (null = đang đóng). */
  protected readonly openSubject = signal<AdminSubjectSummary | null>(null);
  protected readonly docs = signal<DocumentSummary[]>([]);
  protected readonly docsLoading = signal(false);
  protected readonly docsKeyword = signal('');
  protected readonly docsType = signal<FileTypeFilter>('');
  protected readonly docsMeta = signal<PaginationMeta>({
    page: 1,
    limit: SUBJECT_DOC_PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });
  protected readonly docTypeFilters: { value: FileTypeFilter; label: string }[] = [
    { value: '', label: 'Tất cả' },
    { value: 'docx', label: 'DOCX' },
    { value: 'pptx', label: 'PPTX' },
    { value: 'pdf', label: 'PDF' },
  ];
  /** Vị trí ô lọc đang chọn, để "viên thuốc" trượt tới đúng ô. */
  protected readonly docsFilterIndex = computed(() =>
    Math.max(0, this.docTypeFilters.findIndex((filter) => filter.value === this.docsType())),
  );
  /** false cho tới khi lần tải đầu của môn xong: chỉ lúc đó mới hiện skeleton. */
  protected readonly docsLoaded = signal(false);
  private readonly docsBody = viewChild<ElementRef<HTMLElement>>('docsBody');
  private readonly docsContent = viewChild<ElementRef<HTMLElement>>('docsContent');
  /** Mỗi trang 6 thẻ và một môn ít tài liệu, nên hiện đủ số trang thay vì cửa sổ trượt. */
  protected readonly docsPages = computed(() =>
    Array.from({ length: this.docsMeta().totalPages }, (_, index) => index + 1),
  );
  /** Bỏ kết quả của môn/bộ lọc cũ nếu admin đổi lựa chọn khi request trước chưa xong. */
  private docsSeq = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Theo dõi chiều cao nội dung popup (danh sách / rỗng / skeleton) rồi gán cho thân popup.
    effect((onCleanup) => {
      const element = this.docsContent()?.nativeElement;
      if (!element) {
        return;
      }

      const observer = new ResizeObserver(() => this.syncBodyHeight(element));
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });

    this.destroyRef.onDestroy(() => this.stopSearchTimer());
  }

  ngOnInit(): void {
    this.fetch();
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.page()) {
      return;
    }

    this.page.set(page);
  }

  /** Mở popup thêm môn dùng chung; chỉ gọi API khi popup trả về mã + tên hợp lệ. */
  protected async openAddDialog(): Promise<void> {
    if (this.saving()) {
      return;
    }

    const result = await this.addSubjectDialog.open({
      existingCodes: this.subjects().map((subject) => subject.code),
    });

    if (!result) {
      setTimeout(() => this.addButton()?.nativeElement.focus());
      return;
    }

    this.create(result);
  }

  protected countLabel(value: number): string {
    return value < 10 ? `0${value}` : String(value);
  }

  // --- Popup tài liệu của một môn ---

  protected openDocs(subject: AdminSubjectSummary): void {
    this.openSubject.set(subject);
    this.docsKeyword.set('');
    this.docsType.set('');
    this.docs.set([]);
    this.docsLoaded.set(false);
    this.docsMeta.set({ page: 1, limit: SUBJECT_DOC_PAGE_SIZE, total: 0, totalPages: 0 });
    this.fetchDocs(1);
  }

  protected closeDocs(): void {
    this.docsSeq += 1;
    this.stopSearchTimer();
    this.openSubject.set(null);
    this.docs.set([]);
  }

  protected onKeywordInput(event: Event): void {
    this.docsKeyword.set((event.target as HTMLInputElement).value);
    this.stopSearchTimer();
    this.searchTimer = setTimeout(() => this.fetchDocs(1), SEARCH_DEBOUNCE_MS);
  }

  protected setDocsType(type: FileTypeFilter): void {
    if (this.docsType() === type) {
      return;
    }

    this.docsType.set(type);
    this.fetchDocs(1);
  }

  protected goToDocsPage(page: number): void {
    const meta = this.docsMeta();
    if (page < 1 || page > meta.totalPages || page === meta.page) {
      return;
    }

    this.fetchDocs(page);
  }

  /** Các loại tệp khác nhau của tài liệu: 3 tệp .docx chỉ hiện một chip DOCX. */
  protected fileTypes(files: DocumentFile[]): string[] {
    return [...new Set(files.map((file) => fileExtension(file.name)))];
  }

  /**
   * Gán chiều cao thân popup theo nội dung và quyết định có cần thanh cuộn hay không.
   * Ghi thẳng vào DOM (không qua signal) để cùng khung hình với lúc nội dung đổi.
   * Chỉ bật cuộn khi nội dung cao hơn phần popup còn chứa được; ngắn hơn thì không có thanh cuộn.
   */
  private syncBodyHeight(element: HTMLElement): void {
    const body = this.docsBody()?.nativeElement;
    const dialog = body?.closest<HTMLElement>('.subject-docs');
    if (!body || !dialog) {
      return;
    }

    const next = Math.ceil(element.getBoundingClientRect().height);
    if (next === 0) {
      return;
    }

    // Phải khớp `max-height` của `.subject-docs` trong CSS (mobile 92vh, desktop min(88vh, 760px)).
    const isSheet = window.matchMedia('(max-width: 640px)').matches;
    const cap = isSheet ? window.innerHeight * 0.92 : Math.min(window.innerHeight * 0.88, 760);
    // Phần popup ngoài thân (header + toolbar + phân trang + viền), không phụ thuộc chiều cao đang animate.
    const chrome = dialog.offsetHeight - body.offsetHeight;
    const scrollable = next > cap - chrome + 1;

    body.classList.toggle('is-scrollable', scrollable);
    if (body.style.height !== `${next}px`) {
      body.style.height = `${next}px`;
    }
  }

  @HostListener('window:resize')
  protected onResize(): void {
    const element = this.docsContent()?.nativeElement;
    if (element) {
      this.syncBodyHeight(element);
    }
  }

  private stopSearchTimer(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  private fetchDocs(page: number): void {
    const subject = this.openSubject();
    if (!subject) {
      return;
    }

    const seq = ++this.docsSeq;
    const keyword = this.docsKeyword().trim();
    const type = this.docsType();

    this.docsLoading.set(true);

    this.adminService
      .documents({
        status: 'APPROVED',
        subjectIds: [subject.id],
        page,
        limit: SUBJECT_DOC_PAGE_SIZE,
        sort: 'createdAt:desc',
        keyword,
        fileTypes: type ? [type] : undefined,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (seq !== this.docsSeq) {
            return;
          }

          this.docs.set(result.items);
          this.docsMeta.set(result.meta);
          this.docsLoaded.set(true);
          this.docsLoading.set(false);
          this.docsBody()?.nativeElement.scrollTo({ top: 0 });
        },
        error: (error: unknown) => {
          if (seq !== this.docsSeq) {
            return;
          }

          this.docs.set([]);
          this.docsMeta.set({ page, limit: SUBJECT_DOC_PAGE_SIZE, total: 0, totalPages: 0 });
          this.docsLoaded.set(true);
          this.docsLoading.set(false);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.openSubject()) {
      this.closeDocs();
    }
  }

  private create(payload: { code: string; name: string }): void {
    this.saving.set(true);

    this.adminService
      .createSubject(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (subject) => {
          this.saving.set(false);
          this.toasts.success(`Đã thêm môn ${subject.code} — ${subject.name}`);
          this.page.set(1);
          this.fetch();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  /** Hỏi xác nhận bằng popup dùng chung, rồi mới xoá môn. */
  protected async askDelete(subject: AdminSubjectSummary): Promise<void> {
    if (subject.documentCount > 0 || this.deleting()) {
      return;
    }

    const confirmed = await this.confirmDialog.confirm({
      title: `Xoá môn học?`,
    });

    if (!confirmed) {
      return;
    }

    this.deleteSubject(subject);
  }

  private deleteSubject(target: AdminSubjectSummary): void {
    this.deleting.set(true);

    this.adminService
      .removeSubject(target.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deleting.set(false);
          this.toasts.success(`Đã xoá môn "${target.code}"`);
          this.page.update((page) => Math.min(page, this.totalPages()));
          this.fetch();
        },
        error: (error: unknown) => {
          this.deleting.set(false);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  private fetch(): void {
    this.loading.set(true);

    this.adminService
      .subjects()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (subjects) => {
          this.subjects.set(subjects);
          this.page.update((page) => Math.min(page, this.totalPages()));
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.toasts.errorFrom(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }
}