import { DatePipe } from '@angular/common';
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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PaginationMeta, ReportedDocument } from '../../../core/models';
import { AdminService } from '../../../core/services/admin.service';
import { ToastService } from '../../../core/services/toast.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { fileExtension } from '../../../core/utils/format.util';
import { Avatar } from '../../../shared/components/avatar/avatar';
import { DeleteDialogService } from '../../../shared/ui/delete-dialog/delete-dialog.service';

/** 9 thẻ = 3 hàng × 3 cột ở màn rộng. */
const PAGE_SIZE = 9;
const MIN_REASON = 10;
/** Số lý do hiển thị sẵn trên mỗi thẻ; phần còn lại nằm sau nút "Xem thêm". */
const PREVIEW_REASONS = 2;

/**
 * Tài liệu bị sinh viên báo lỗi (admin).
 *
 * Một request `GET /api/admin/reports`: mỗi tài liệu kèm số lượt báo và nội dung
 * các lượt báo. Admin xoá tài liệu vi phạm (dùng popup lý do gửi tác giả) hoặc
 * bỏ qua báo lỗi để tài liệu tiếp tục hiển thị.
 */
@Component({
  selector: 'app-admin-document-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, Avatar],
  templateUrl: './admin-document-reports.html',
  styleUrl: './admin-document-reports.css',
})
export class AdminDocumentReports implements OnInit {
  private readonly adminApi = inject(AdminService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toasts = inject(ToastService);
  private readonly deleteDialog = inject(DeleteDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly items = signal<ReportedDocument[]>([]);
  /**
   * Tài liệu được mở từ card chat của admin: trang chỉ hiện đúng thẻ đó,
   * để bấm "Xoá" hoặc "Bỏ qua" ngay thay vì dò trong danh sách.
   */
  protected readonly focusId = signal<string | null>(null);
  protected readonly meta = signal<PaginationMeta>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });
  protected readonly loading = signal(true);
  protected readonly busyId = signal<string | null>(null);
  protected readonly errors = signal<string[]>([]);
  /** Id các tài liệu đang mở rộng danh sách lý do. */
  protected readonly expandedIds = signal<ReadonlySet<string>>(new Set());

  /** Tối đa 5 số trang quanh trang hiện tại, giống trang duyệt bài. */
  protected readonly pages = computed(() => {
    const { page, totalPages } = this.meta();
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);

    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  });

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const focus = params.get('focus');
        this.focusId.set(focus);
        this.fetch(1);
      });
  }

  /** Bỏ chế độ "chỉ xem một tài liệu" — quay lại toàn bộ danh sách bị báo lỗi. */
  protected clearFocus(): void {
    this.focusId.set(null);
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParamsHandling: 'merge',
      queryParams: { focus: null },
    });
  }

  protected fileTypes(item: ReportedDocument): string[] {
    return [
      ...new Set(
        item.document.files
          .map((file) => fileExtension(file.name))
          .filter(Boolean),
      ),
    ];
  }

  protected isExpanded(item: ReportedDocument): boolean {
    return this.expandedIds().has(item.document.id);
  }

  protected toggle(item: ReportedDocument): void {
    const next = new Set(this.expandedIds());

    if (!next.delete(item.document.id)) {
      next.add(item.document.id);
    }

    this.expandedIds.set(next);
  }

  /** Thu gọn: chỉ vài lý do đầu; mở rộng: toàn bộ (cuộn trong khung). */
  protected visibleReports(item: ReportedDocument) {
    return this.isExpanded(item) ? item.reports : item.reports.slice(0, PREVIEW_REASONS);
  }

  protected hiddenCount(item: ReportedDocument): number {
    return Math.max(0, item.reports.length - PREVIEW_REASONS);
  }

  /** "user a, ngn và 3 người khác" — luôn gọn một dòng dù có bao nhiêu người báo. */
  protected reporterSummary(item: ReportedDocument): string {
    const names = [...new Set(item.reports.map((report) => report.reporter.fullName))];

    if (names.length <= 2) {
      return names.join(' và ');
    }

    return `${names.slice(0, 2).join(', ')} và ${names.length - 2} người khác`;
  }

  protected goToPage(page: number): void {
    const meta = this.meta();
    if (page < 1 || page > meta.totalPages || page === meta.page) {
      return;
    }

    this.fetch(page);
  }

  /** Mở popup lý do dùng chung; xác nhận mới xoá tài liệu và báo cho tác giả. */
  protected async remove(item: ReportedDocument): Promise<void> {
    if (this.busyId()) {
      return;
    }

    const result = await this.deleteDialog.open({
      title: 'Xoá tài liệu bị báo lỗi',
      itemName: item.document.title,
      reasonLabel: 'Lý do gửi cho tác giả',
      minLength: MIN_REASON,
      maxLength: 500,
    });

    if (!result) {
      return;
    }

    this.busyId.set(item.document.id);

    this.adminApi
      .removeDocument(item.document.id, result.reason)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busyId.set(null);
          this.toasts.success(`Đã xoá "${item.document.title}"`);
          this.refreshAfterChange(item.document.id);
        },
        error: (error: unknown) => {
          this.busyId.set(null);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  /** Bỏ qua mọi báo lỗi của tài liệu; tài liệu vẫn hiển thị bình thường. */
  protected dismiss(item: ReportedDocument): void {
    if (this.busyId()) {
      return;
    }

    this.busyId.set(item.document.id);

    this.adminApi
      .dismissDocumentReports(item.document.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busyId.set(null);
          this.toasts.success(`Đã bỏ qua báo lỗi của "${item.document.title}"`);
          this.refreshAfterChange(item.document.id);
        },
        error: (error: unknown) => {
          this.busyId.set(null);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }

  /** Tài liệu vừa xử lý biến mất: lùi về trang trước nếu trang hiện tại trống. */
  private refreshAfterChange(documentId: string): void {
    const remaining = this.items().filter((item) => item.document.id !== documentId);

    if (remaining.length === 0 && this.meta().page > 1) {
      this.fetch(this.meta().page - 1);
      return;
    }

    this.fetch(this.meta().page);
  }

  private fetch(page: number): void {
    this.loading.set(true);
    this.errors.set([]);

    this.adminApi
      .reports(page, PAGE_SIZE, this.focusId() ?? undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.items.set(result.items);
          this.meta.set(result.meta);
          this.expandedIds.set(new Set());
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.items.set([]);
          this.meta.set({ page, limit: PAGE_SIZE, total: 0, totalPages: 0 });
          this.errors.set(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }
}