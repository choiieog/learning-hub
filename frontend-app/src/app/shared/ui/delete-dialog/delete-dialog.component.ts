import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { DeleteDialogService } from './delete-dialog.service';

/**
 * Popup xoá kèm lý do gửi cho tác giả — gắn một lần trong `App`,
 * mở bằng `DeleteDialogService.open()`. Bấm nền, "Huỷ" hoặc Esc đều trả về `null`.
 */
@Component({
  selector: 'app-delete-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (svc.state(); as s) {
      <div class="backdrop" (click)="svc.cancel()">
        <div
          class="ring"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="dd-title"
          (click)="$event.stopPropagation()"
        >
          <div class="card">
            <div class="top">
              <svg class="icon" viewBox="0 0 40 44" aria-hidden="true">
                <rect x="14" y="2" width="12" height="5.5" rx="2" fill="#ff5a4d" />
                <rect x="3.5" y="7" width="33" height="6.5" rx="2.5" fill="#ff3b2f" />
                <path
                  d="M7 16.5h26l-2.3 21a3.2 3.2 0 0 1-3.2 2.9H12.5a3.2 3.2 0 0 1-3.2-2.9z"
                  fill="#e8281c"
                />
                <g stroke="#a8150c" stroke-width="2.6" stroke-linecap="round">
                  <line x1="15.2" y1="23" x2="15.2" y2="34" />
                  <line x1="24.8" y1="23" x2="24.8" y2="34" />
                </g>
              </svg>

              <button type="button" class="close" aria-label="Đóng" (click)="svc.cancel()">
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                  <path
                    d="M3 3l10 10M13 3L3 13"
                    stroke="#fff"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </div>

            <h2 id="dd-title" style="margin-top: 10px; font-size: 21px;">{{ s.title }}</h2>
            @if (s.itemName) {
              <p class="subtitle">{{ s.itemName }}</p>
            }

            @if (s.requireReason) {
              <label class="label" for="dd-reason">
                {{ s.reasonLabel }} <span class="star">*</span>
              </label>
              <textarea
                #reasonInput
                id="dd-reason"
                rows="3"
                [attr.maxlength]="s.maxLength"
                [placeholder]="s.placeholder"
                [value]="svc.reason()"
                (input)="onInput($event)"
              ></textarea>
              <p class="hint" [class.warn]="svc.reason().length > 0 && !valid()">
                {{ svc.reason().length }}/{{ s.maxLength }} ký tự — cần ít nhất {{ s.minLength }} ký
                tự
              </p>
            }

            <div class="actions">
              <button type="button" class="btn danger" [disabled]="!valid()" (click)="svc.confirm()">
                {{ s.confirmText }}
              </button>
              <button type="button" class="btn light" (click)="svc.cancel()">
                {{ s.cancelText }}
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
  styleUrl: './delete-dialog.component.css',
})
export class DeleteDialogComponent {
  protected readonly svc = inject(DeleteDialogService);
  private readonly reasonInput = viewChild<ElementRef<HTMLTextAreaElement>>('reasonInput');

  readonly valid = computed(() => {
    const s = this.svc.state();
    if (!s) return false;
    return !s.requireReason || this.svc.reason().trim().length >= s.minLength;
  });

  constructor() {
    // Tự focus vào ô lý do khi popup mở
    effect(() => {
      if (this.svc.state() && this.reasonInput()) {
        queueMicrotask(() => this.reasonInput()?.nativeElement.focus());
      }
    });
  }

  onInput(event: Event): void {
    this.svc.reason.set((event.target as HTMLTextAreaElement).value);
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.svc.state()) this.svc.cancel();
  }
}
