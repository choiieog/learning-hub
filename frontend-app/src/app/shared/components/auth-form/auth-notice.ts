import { DestroyRef, inject, signal } from '@angular/core';

/** Thời gian khung thông báo thu lại — khớp transition của `.af-collapse` trong auth-form.css. */
const COLLAPSE_MS = 420;

/**
 * "Ô thông báo" dùng chung cho các trang auth: một khung <app-auth-alert> duy nhất, nội dung và màu
 * (error | success) đổi theo kết quả. Khi đang có khung mở mà có kết quả mới, khung cũ thu lại trước,
 * xong mới đổi nội dung và mở khung mới — nên hai khung không bao giờ chuyển động ngược hướng nhau.
 *
 *   protected readonly notice = createAuthNotice();   // trong field initializer của component
 *
 *   <app-auth-alert [variant]="notice.variant()" [open]="notice.open()">
 *     <p>{{ notice.text() }}</p>
 *   </app-auth-alert>
 *
 *   notice.hide();                          // thu khung (vd. ngay khi bấm nút)
 *   notice.show('Đã gửi lại email', 'success');
 */
export class AuthNotice {
  readonly open = signal(false);
  readonly text = signal('');
  readonly variant = signal<'error' | 'success'>('error');

  private timer: ReturnType<typeof setTimeout> | undefined;
  private closedAt: number | null = null;

  constructor(destroyRef: DestroyRef) {
    destroyRef.onDestroy(() => clearTimeout(this.timer));
  }

  /** Thu khung hiện tại (nếu đang mở) và huỷ khung đang chờ mở. Nội dung giữ nguyên cho tới khi thu xong. */
  hide(): void {
    clearTimeout(this.timer);

    if (this.open()) {
      this.closedAt = Date.now();
      this.open.set(false);
    }
  }

  /** Hiện kết quả mới; nếu đang có khung khác mở thì thu nó trước rồi mới mở khung này. */
  show(text: string, variant: 'error' | 'success'): void {
    if (this.open()) {
      this.hide();
    }

    clearTimeout(this.timer);

    const apply = () => {
      this.closedAt = null;
      this.text.set(text);
      this.variant.set(variant);
      this.open.set(true);
    };

    const wait =
      this.closedAt === null ? 0 : Math.max(0, COLLAPSE_MS - (Date.now() - this.closedAt));

    if (wait === 0) {
      apply();
    } else {
      this.timer = setTimeout(apply, wait);
    }
  }
}

export function createAuthNotice(): AuthNotice {
  return new AuthNotice(inject(DestroyRef));
}