import { ChangeDetectionStrategy, Component, ViewEncapsulation, input } from '@angular/core';

/**
 * Khung chung của mọi trang trong /auth: tiêu đề + phụ đề + (tuỳ chọn) biểu tượng, có motion vào trang.
 * Nạp luôn CSS dùng chung `auth-form.css` (toàn cục) cho cả AuthField / AuthAlert / AuthSubmit,
 * nên mọi trang auth phải bọc nội dung trong <app-auth-page>.
 *
 * - Nội dung mặc định: thân trang (form, alert...).
 * - Phần chân trang: đặt thẻ có thuộc tính `afFooter`, ví dụ
 *   <p afFooter class="af-foot af-in" style="--i: 7">...</p>
 *
 * Thứ tự motion (`--i`): không có badge → tiêu đề 0, phụ đề 1, nội dung từ 2.
 * Có badge → badge 0, tiêu đề 1, phụ đề 2, nội dung từ 3.
 */
@Component({
  selector: 'app-auth-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  styleUrl: './auth-form.css',
  // `title="..."` viết trên <app-auth-page> là input, nhưng trình duyệt vẫn coi nó là attribute
  // và hiện tooltip khi rê chuột -> gỡ attribute khỏi host.
  host: { '[attr.title]': 'null' },
  template: `
    <header>
      @if (badge(); as kind) {
        <div class="af-badge af-in" [class.af-badge-warn]="kind === 'alert'" [class.af-badge-success]="kind === 'check'" [class.af-badge-pulse]="kind === 'mail-check'" style="--i: 0" aria-hidden="true">
          @switch (kind) {
            @case ('mail-check') {
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M3.5 7.5A2.25 2.25 0 0 1 5.75 5.25h10.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                <path d="M20.5 11V16.5a2.25 2.25 0 0 1-2.25 2.25H5.75A2.25 2.25 0 0 1 3.5 16.5v-9L10.4 12.2a3 3 0 0 0 3.4 0L16 10.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                <path d="m17.5 6.25 1.6 1.6 3-3.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            }
            @case ('key') {
              <svg viewBox="0 0 24 24" fill="none">
                <circle cx="8.5" cy="14.5" r="3.75" stroke="currentColor" stroke-width="1.6" />
                <path d="m11.3 11.7 7.2-7.2M15.5 7.5l2.5 2.5M13.5 9.5l1.75 1.75" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            }
            @case ('check') {
              <svg viewBox="0 0 24 24" fill="none">
                <circle class="af-check-ring" cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6" />
                <path class="af-check-mark" d="m8.3 12.3 2.6 2.6 4.9-5.3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            }
            @case ('loading') {
              <svg viewBox="0 0 24 24" fill="none" class="af-badge-spinner">
                <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-opacity="0.22" stroke-width="2" />
                <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              </svg>
            }
            @case ('alert') {
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M12 4.25 21 19.5H3L12 4.25Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
                <path d="M12 10v4.2M12 16.9h.01" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            }
          }
        </div>
      }
      <h1 class="af-title af-in" [style.--i]="badge() ? 1 : 0">{{ title() }}</h1>
      @if (subtitle()) {
        <p class="af-sub af-in" [style.--i]="badge() ? 2 : 1">{{ subtitle() }}</p>
      }
    </header>
    <ng-content />
    <ng-content select="[afFooter]" />
  `,
})
export class AuthPage {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly badge = input<'mail-check' | 'key' | 'check' | 'alert' | 'loading' | null>(null);
}