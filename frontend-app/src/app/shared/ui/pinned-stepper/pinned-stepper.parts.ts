import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

export const STEPPER_ICONS = {
  book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13" />',
  image: '<rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" />',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6" />',
  chevron: '<path d="m9 5.5 6.5 6.5L9 18.5" />',
};

export type StepperIconName = keyof typeof STEPPER_ICONS;

@Component({
  selector: 'ps-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `<svg class="ps-svg" [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor" [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" [innerHTML]="html()"></svg>`,
})
export class PinnedStepperIconComponent {
  name = input.required<StepperIconName>();
  size = input(16);
  stroke = input(1.7);
  private sanitizer = inject(DomSanitizer);
  html = computed(() => this.sanitizer.bypassSecurityTrustHtml(STEPPER_ICONS[this.name()]));
}

/** Đường kính đốm sáng (tính theo % bề ngang khung) ở bước đầu và bước cuối. */
const GLOW_MIN = 26;
const GLOW_MAX = 104;

/**
 * Nền cố định #0f2d33 + một đốm sáng nằm im ở góc trên phải.
 * Đốm bắt đầu nhỏ; mỗi lần mũi tên bắn trúng, `level` tăng một nấc và đốm nở rộng thêm.
 */
@Component({
  selector: 'ps-backdrop',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `<div class="ps-backdrop" aria-hidden="true" [style.--ps-gw]="size()">
    <div class="ps-glow">
      <div class="ps-glow-halo"></div>
      <div class="ps-glow-dots"></div>
      <div class="ps-glow-core"></div>
    </div>
    <div class="ps-ring"><i></i></div>
  </div>`,
})
export class PinnedStepperBackdropComponent {
  /** Nấc hiện tại: 0 = nhỏ nhất, count - 1 = rộng nhất. */
  level = input(0);
  count = input(4);

  size = computed(() => {
    const last = Math.max(1, this.count() - 1);
    const t = Math.max(0, Math.min(this.level(), last)) / last;
    return (GLOW_MIN + (GLOW_MAX - GLOW_MIN) * t).toFixed(2) + '%';
  });
}

@Component({
  selector: 'ps-vista',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PinnedStepperBackdropComponent],
  host: { style: 'display: contents' },
  template: `<div [class]="'ps-vista' + (extraClass() ? ' ' + extraClass() : '')">
    <ps-backdrop [level]="level()" [count]="count()" />
    <ng-content />
  </div>`,
})
export class PinnedStepperVistaComponent {
  level = input(0);
  count = input(4);
  extraClass = input('');
}
