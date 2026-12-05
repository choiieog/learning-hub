import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  AiDocumentReview,
  DocumentFile,
  DocumentStatus,
  DocumentSummary,
  ModerationQuery,
  PaginationMeta,
} from '../../../core/models';
import { AdminService } from '../../../core/services/admin.service';
import { ToastService } from '../../../core/services/toast.service';
import { apiErrorMessage, getApiErrorMessages } from '../../../core/utils/api-error.util';
import { DOCUMENT_STATUS_LABEL } from '../../../core/utils/document-status.util';
import { fileExtension, formatFileSize, initials } from '../../../core/utils/format.util';
import { Avatar } from '../../../shared/components/avatar/avatar';

const PAGE_SIZE = 6;
const MIN_REJECT_REASON = 10;

type StatusTab = { value: DocumentStatus; label: string };

/**
 * Phê duyệt bài viết (admin).
 *
 * Danh sách theo trạng thái + panel xem trước: PDF hiển thị ngay trong iframe
 * (file phục vụ từ /api/files), DOCX/PPTX mở ở tab mới. Duyệt, hoặc từ chối kèm
 * lý do — từ chối xoá hẳn tài liệu và gửi lý do cho tác giả qua thông báo.
 */
@Component({
  selector: 'app-admin-document-approval',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe, RouterLink, Avatar],
  templateUrl: './admin-document-approval.html',
  styleUrl: './admin-document-approval.css',
})
export class AdminDocumentApproval implements OnInit {
  private readonly adminApi = inject(AdminService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toasts = inject(ToastService);

  protected readonly minRejectReason = MIN_REJECT_REASON;

  protected readonly tabs: StatusTab[] = [
    { value: 'PENDING', label: DOCUMENT_STATUS_LABEL.PENDING },
    { value: 'APPROVED', label: DOCUMENT_STATUS_LABEL.APPROVED },
  ];

  protected readonly status = signal<DocumentStatus>('PENDING');
  protected readonly items = signal<DocumentSummary[]>([]);
  protected readonly meta = signal<PaginationMeta>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });
  protected readonly loading = signal(true);
  protected readonly selected = signal<DocumentSummary | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly rejectTarget = signal<DocumentSummary | null>(null);
  protected readonly rejectReason = signal('');
  protected readonly rejectError = signal('');

  /** Kết quả "Nhờ AI kiểm tra" của tài liệu đang chọn (null = chưa chạy). */
  protected readonly review = signal<AiDocumentReview | null>(null);
  protected readonly reviewLoading = signal(false);
  protected readonly reviewError = signal('');
  /** Bỏ kết quả của tài liệu cũ nếu admin đổi lựa chọn khi request trước chưa xong. */
  private reviewSeq = 0;

  /** Tối đa 5 số trang quanh trang hiện tại, giống phân trang thư viện. */
  protected readonly pages = computed(() => {
    const { page, totalPages } = this.meta();
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);

    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  });
  /** Tài liệu cần mở sẵn khi đến từ dashboard (`?documentId=...`). */
  private readonly pendingSelectId = signal<string | null>(null);

  ngOnInit(): void {
    // Link từ Tổng quan và từ "Có thể trùng tài liệu đã duyệt" (đang đứng sẵn ở trang này)
    // đều truyền `status` + `documentId`: nghe query thay vì đọc snapshot để chuyển tab và
    // chọn đúng tài liệu cả khi component không bị tạo lại.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const status = params.get('status');
        if (status === 'APPROVED' || status === 'PENDING') {
          this.status.set(status);
        }

        this.pendingSelectId.set(params.get('documentId'));
        this.fetch(1);
      });
  }

  protected setStatus(status: DocumentStatus): void {
    if (this.status() === status) {
      return;
    }

    this.status.set(status);
    this.selected.set(null);
    this.resetReview();
    this.fetch(1);
  }

  protected select(item: DocumentSummary): void {
    if (this.selected()?.id === item.id) {
      return;
    }

    this.resetReview();
    this.selected.set(item);
  }

  /**
   * Gọi AI kiểm tra tài liệu đang chọn. Chỉ chạy khi admin bấm — mở trang hay
   * chọn tài liệu không tốn hạn mức.
   */
  protected runReview(item: DocumentSummary): void {
    if (this.reviewLoading()) {
      return;
    }

    const seq = ++this.reviewSeq;
    this.reviewLoading.set(true);
    this.reviewError.set('');
    this.review.set(null);

    this.adminApi
      .reviewDocument(item.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (review) => {
          if (seq !== this.reviewSeq) {
            return;
          }

          this.review.set(review);
          this.reviewLoading.set(false);
        },
        error: (error: unknown) => {
          if (seq !== this.reviewSeq) {
            return;
          }

          const message = apiErrorMessage(error);
          this.reviewError.set(message);
          this.reviewLoading.set(false);
          this.toasts.error(message);
        },
      });
  }

  private resetReview(): void {
    this.reviewSeq += 1;
    this.review.set(null);
    this.reviewError.set('');
    this.reviewLoading.set(false);
  }

  protected statusLabel(status: DocumentStatus): string {
    return DOCUMENT_STATUS_LABEL[status];
  }

  protected fileTypeName(file: DocumentFile): string {
    return fileExtension(file.name);
  }

  /** Các loại tệp khác nhau của tài liệu: 3 tệp .docx chỉ hiện một chip DOCX, không lặp ba lần. */
  protected fileTypes(files: DocumentFile[]): string[] {
    return [...new Set(files.map((file) => fileExtension(file.name)))];
  }

  protected size(file: DocumentFile): string {
    return formatFileSize(file.size);
  }

  /**
   * Trang đọc nội dung tệp trong console quản trị (mở cùng tab). Kèm `doc`/`status` để nút quay lại
   * mở đúng tài liệu đang chọn và đúng tab, thay vì về danh sách với tài liệu đầu tiên.
   */
  protected viewerParams(file: DocumentFile): Record<string, string> {
    const id = this.selected()?.id;

    return { src: file.url, name: file.name, ...(id ? { doc: id, status: this.status() } : {}) };
  }

  protected authorInitials(fullName: string): string {
    return initials(fullName);
  }

  protected readValue(event: Event): string {
    return (event.target as HTMLTextAreaElement).value;
  }

  protected goToPage(page: number): void {
    const meta = this.meta();
    if (page < 1 || page > meta.totalPages || page === meta.page) {
      return;
    }

    this.selected.set(null);
    this.fetch(page);
  }

  protected approve(item: DocumentSummary): void {
    if (this.busyId()) {
      return;
    }

    this.busyId.set(item.id);

    this.adminApi
      .approveDocument(item.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busyId.set(null);
          this.toasts.success(`Đã duyệt "${item.title}"`);
          this.selected.set(null);
          this.resetReview();
          this.fetch(this.meta().page);
        },
        error: (error: unknown) => {
          this.busyId.set(null);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  protected openReject(item: DocumentSummary): void {
    this.rejectTarget.set(item);
    this.rejectReason.set('');
    this.rejectError.set('');
  }

  protected closeReject(): void {
    if (this.busyId()) {
      return;
    }

    this.rejectTarget.set(null);
    this.rejectReason.set('');
    this.rejectError.set('');
  }

  protected confirmReject(): void {
    const target = this.rejectTarget();
    const reason = this.rejectReason().trim();

    if (!target) {
      return;
    }

    if (reason.length < MIN_REJECT_REASON) {
      this.rejectError.set(`Lý do cần ít nhất ${MIN_REJECT_REASON} ký tự`);
      return;
    }

    this.busyId.set(target.id);
    this.rejectError.set('');

    this.adminApi
      .rejectDocument(target.id, reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busyId.set(null);
          this.rejectTarget.set(null);
          this.rejectReason.set('');
          this.toasts.success(`Đã xoá "${target.title}"`);
          this.selected.set(null);
          this.fetch(this.meta().page);
        },
        error: (error: unknown) => {
          this.busyId.set(null);
          this.rejectError.set(apiErrorMessage(error));
        },
      });
  }

  /**
   * Hàng chờ duyệt xếp theo thứ tự đăng (cũ nhất trước) để admin xử lý đúng lượt;
   * tab đã duyệt vẫn mới nhất trước.
   */
  private moderationQuery(page: number): ModerationQuery {
    return {
      status: this.status(),
      page,
      limit: PAGE_SIZE,
      sort: this.status() === 'PENDING' ? 'createdAt:asc' : 'createdAt:desc',
    };
  }

  /** Tìm tài liệu được yêu cầu ở các trang sau, dừng khi thấy hoặc hết trang. */
  private locateDocument(documentId: string, page: number): void {
    this.adminApi
      .documents(this.moderationQuery(page))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          const found = result.items.find((item) => item.id === documentId);

          if (found) {
            this.items.set(result.items);
            this.meta.set(result.meta);
            this.selected.set(found);
            this.pendingSelectId.set(null);
            return;
          }

          if (page < result.meta.totalPages) {
            this.locateDocument(documentId, page + 1);
            return;
          }

          this.pendingSelectId.set(null);
        },
        error: () => this.pendingSelectId.set(null),
      });
  }

  private fetch(page: number): void {
    this.loading.set(true);
    this.resetReview();

    this.adminApi
      .documents(this.moderationQuery(page))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.items.set(result.items);
          this.meta.set(result.meta);
          this.loading.set(false);

          const wantedId = this.pendingSelectId();
          if (wantedId) {
            const wanted = result.items.find((item) => item.id === wantedId);

            if (wanted) {
              this.selected.set(wanted);
              this.pendingSelectId.set(null);
              return;
            }

            // Tài liệu nằm ở trang khác (mặc định sắp theo ngày tạo) → tìm tiếp.
            if (result.meta.totalPages > 1) {
              this.locateDocument(wantedId, 2);
              return;
            }

            this.pendingSelectId.set(null);
          }

          const current = this.selected();
          const stillVisible = current && result.items.some((item) => item.id === current.id);
          if (!stillVisible) {
            this.selected.set(result.items[0] ?? null);
          }
        },
        error: (error: unknown) => {
          this.items.set([]);
          this.selected.set(null);
          this.meta.set({ page, limit: PAGE_SIZE, total: 0, totalPages: 0 });
          this.toasts.errorFrom(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }
}
