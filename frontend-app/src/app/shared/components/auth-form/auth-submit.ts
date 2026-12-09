import { ChangeDetectionStrategy, Component, ViewEncapsulation, input } from '@angular/core';

/**
 * Nút dùng chung của form auth, có spinner khi `loading`.
 * - variant `primary`: nút chính (nền xanh đen, mũi tên, vệt sáng) — mặc định, dùng cho submit.
 * - variant `outline`: nút viền, full-width (vd. "Gửi lại email").
 * - variant `ghost`: nút nhỏ đặt trong alert.
 * Với type="button" thì lắng nghe `(click)` trên chính <app-auth-submit>.
 */
@Component({
  selector: 'app-auth-submit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    <button
      class="af-btn"
      [class.af-btn-primary]="variant() === 'primary'"
      [class.af-btn-outline]="variant() === 'outline'"
      [class.af-btn-ghost]="variant() === 'ghost'"
      [class.af-in]="index() !== null"
      [style.--i]="index()"
      [type]="type()"
      [disabled]="disabled() || loading()"
      [attr.aria-busy]="loading()"
    >
      @if (loading()) {
        <span class="af-spinner" aria-hidden="true"></span>
      }
      <span>{{ loading() ? loadingLabel() || label() : label() }}</span>
      <!-- @if (variant() === 'primary' && !loading()) {
        <svg viewBox="0 0 20 20" fill="none" class="af-arrow" aria-hidden="true">
          <path d="M4.5 10h11m0 0-4-4m4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      } -->
    </button>
  `,
})
export class AuthSubmit {
  readonly label = input.required<string>();
  readonly loadingLabel = input('');
  readonly loading = input(false);
  readonly disabled = input(false);
  readonly type = input<'submit' | 'button'>('submit');
  readonly variant = input<'primary' | 'outline' | 'ghost'>('primary');
  /** Thứ tự trong chuỗi motion vào trang (bỏ trống = không animate vào). */
  readonly index = input<number | null>(null);
}
