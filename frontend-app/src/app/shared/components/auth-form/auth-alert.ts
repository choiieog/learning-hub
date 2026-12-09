import { ChangeDetectionStrategy, Component, ViewEncapsulation, input } from '@angular/core';

/**
 * Khung thông báo dùng chung. `variant`: error (đỏ dịu) | info (xanh teal) | success (xanh lá).
 * Nội dung đặt bên trong thẻ; dùng class `af-alert-title` cho dòng tiêu đề đậm.
 */
@Component({
  selector: 'app-auth-alert',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    <div
      class="af-collapse"
      [class.is-open]="open()"
      [attr.inert]="open() ? null : ''"
      [attr.aria-hidden]="open() ? null : true"
    >
      <div class="af-collapse-inner">
        <div
          class="af-alert"
          [class.af-alert-error]="variant() === 'error'"
          [class.af-alert-info]="variant() === 'info'"
          [class.af-alert-success]="variant() === 'success'"
          [attr.role]="variant() === 'error' ? 'alert' : 'status'"
          [attr.aria-live]="variant() === 'error' ? 'polite' : null"
        >
          @switch (variant()) {
            @case ('error') {
              <svg viewBox="0 0 20 20" fill="none" class="af-alert-icon" aria-hidden="true">
                <circle cx="10" cy="10" r="7.25" stroke="currentColor" stroke-width="1.5" />
                <path d="M10 6.2v4.3M10 13.3h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
            }
            @case ('success') {
              <svg viewBox="0 0 20 20" fill="none" class="af-alert-icon" aria-hidden="true">
                <circle cx="10" cy="10" r="7.25" stroke="currentColor" stroke-width="1.5" />
                <path d="m6.9 10.2 2.1 2.1 4.1-4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            }
            @default {
              <svg viewBox="0 0 20 20" fill="none" class="af-alert-icon" aria-hidden="true">
                <path d="M3.5 6.5A1.75 1.75 0 0 1 5.25 4.75h9.5A1.75 1.75 0 0 1 16.5 6.5v7a1.75 1.75 0 0 1-1.75 1.75h-9.5A1.75 1.75 0 0 1 3.5 13.5v-7Z" stroke="currentColor" stroke-width="1.5" />
                <path d="m4 6.5 6 4.25 6-4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            }
          }
          <div class="af-alert-body"><ng-content /></div>
        </div>
      </div>
    </div>
  `,
})
export class AuthAlert {
  readonly variant = input<'error' | 'info' | 'success'>('info');
  /**
   * Mở/đóng có chuyển động co giãn. Nên luôn render alert và điều khiển bằng `open`
   * (thay vì @if) để lúc đóng nó thu lên mượt; giữ nguyên nội dung cho tới khi đóng xong.
   */
  readonly open = input(true);
}