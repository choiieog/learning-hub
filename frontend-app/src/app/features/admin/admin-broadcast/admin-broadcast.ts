import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AppNotification, PaginationMeta } from '../../../core/models';
import { AdminService } from '../../../core/services/admin.service';
import { ToastService } from '../../../core/services/toast.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';

/** Số thông báo mỗi trang trong cột "Đã gửi gần đây". */
const SENT_PAGE_SIZE = 3;

/**
 * Gửi thông báo hàng loạt (admin).
 *
 * Backend lưu một row `Notification.userId = null` (`POST /api/admin/notifications/broadcast`),
 * nên mọi sinh viên thấy cùng một tin trong chuông và trang `/notifications`.
 * Không sửa được sau khi gửi; gửi nhầm thì thu hồi ở danh sách "Đã gửi gần đây" (xoá hẳn
 * row dùng chung, `NotificationRead` của mọi người bị dọn theo cascade).
 */
@Component({
  selector: 'app-admin-broadcast',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './admin-broadcast.html',
  styleUrl: './admin-broadcast.css',
})
export class AdminBroadcast {
  private readonly fb = inject(FormBuilder);
  private readonly adminApi = inject(AdminService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toasts = inject(ToastService);

  protected readonly submitting = signal(false);
  protected readonly sentItems = signal<AppNotification[]>([]);
  protected readonly sentMeta = signal<PaginationMeta>({
    page: 1,
    limit: SENT_PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });
  protected readonly loadingSent = signal(true);
  /** Thông báo đang chờ xác nhận thu hồi (thay cho `confirm()` mặc định của trình duyệt). */
  protected readonly revokeTarget = signal<AppNotification | null>(null);
  protected readonly revoking = signal(false);

  constructor() {
    this.loadSent(1);
  }

  /** "X–Y trong N thông báo" theo đúng pattern phân trang của thư viện. */
  protected readonly sentRange = computed(() => {
    const meta = this.sentMeta();

    if (meta.total === 0) {
      return '0 thông báo';
    }

    const from = (meta.page - 1) * meta.limit + 1;
    const to = Math.min(meta.page * meta.limit, meta.total);

    return `${from}–${to} trong ${meta.total} thông báo`;
  });

  /** Tối đa 5 số trang quanh trang hiện tại. */
  protected readonly sentPages = computed(() => {
    const { page, totalPages } = this.sentMeta();
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);

    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  });

  private loadSent(page: number): void {
    this.loadingSent.set(true);

    this.adminApi
      .broadcastNotifications(page, SENT_PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.sentItems.set(result.items);
          this.sentMeta.set(result.meta);
          this.loadingSent.set(false);
        },
        error: (error: unknown) => {
          this.toasts.error(getApiErrorMessages(error).join(' '));
          this.loadingSent.set(false);
        },
      });
  }

  protected goToSentPage(page: number): void {
    if (page < 1 || page > this.sentMeta().totalPages) {
      return;
    }

    this.loadSent(page);
  }

  /** Thu hồi thông báo chung: xoá hẳn nên mở hộp thoại xác nhận trước. */
  protected askRevoke(item: AppNotification): void {
    this.revokeTarget.set(item);
  }

  protected cancelRevoke(): void {
    if (this.revoking()) {
      return;
    }

    this.revokeTarget.set(null);
  }

  protected confirmRevoke(item: AppNotification): void {
    this.revoking.set(true);

    this.adminApi
      .removeBroadcastNotification(item.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.revoking.set(false);
          this.revokeTarget.set(null);
          this.toasts.success(`Đã thu hồi thông báo “${item.title}”.`);
          // Xoá tin cuối cùng của trang thì lùi về trang trước, còn lại nạp lại đúng trang đang xem.
          const emptyPage = this.sentItems().length === 1 && this.sentMeta().page > 1;
          this.loadSent(emptyPage ? this.sentMeta().page - 1 : this.sentMeta().page);
        },
        error: (error: unknown) => {
          this.revoking.set(false);
          this.toasts.error(getApiErrorMessages(error).join(' '));
        },
      });
  }

  protected readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(120)]],
    message: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(1000)]],
  });

  /** Theo dõi giá trị form để bộ đếm ký tự và bản xem trước cập nhật ngay khi gõ. */
  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  protected readonly titleLength = computed(() => (this.formValue().title ?? '').length);
  protected readonly messageLength = computed(() => (this.formValue().message ?? '').length);
  protected readonly previewTitle = computed(
    () => (this.formValue().title ?? '').trim() || 'Tiêu đề thông báo',
  );
  protected readonly previewMessage = computed(
    () =>
      (this.formValue().message ?? '').trim() || 'Nội dung thông báo sẽ hiện ở đây khi bạn nhập',
  );

  protected showError(control: 'title' | 'message'): boolean {
    const field = this.form.controls[control];

    return field.touched && field.invalid;
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);

    const { title, message } = this.form.getRawValue();

    this.adminApi
      .broadcastNotification({ title: title.trim(), message: message.trim() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (notification) => {
          this.submitting.set(false);
          this.toasts.success(`Đã gửi “${notification.title}” tới mọi sinh viên.`);
          this.form.reset();
          this.loadSent(1);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.toasts.error(getApiErrorMessages(error).join(' '));
        },
      });
  }
}
