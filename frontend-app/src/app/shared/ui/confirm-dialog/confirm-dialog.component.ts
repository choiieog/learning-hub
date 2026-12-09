import { Component, ElementRef, HostListener, effect, inject, viewChild } from '@angular/core';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';

/**
 * Popup xác nhận xoá dùng chung — gắn một lần trong `App`, mở bằng `ConfirmDialogService.confirm()`.
 * Bấm nền, bấm "Huỷ" hoặc nhấn Esc đều trả về `false`.
 */
@Component({
  selector: 'app-confirm-dialog',
  template: `
    @if (svc.state(); as s) {
      <div class="backdrop" (click)="svc.close(false)">
        <div
          #frame
          class="frame"
          role="alertdialog"
          tabindex="-1"
          aria-modal="true"
          aria-labelledby="cd-title"
          aria-describedby="cd-msg"
          (click)="$event.stopPropagation()"
        >
          <div class="card">
            <svg class="icon" viewBox="0 0 120 130" aria-hidden="true">
              <defs>
                <linearGradient id="cd-lid" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#ff8677" />
                  <stop offset="0.45" stop-color="#f4503f" />
                  <stop offset="1" stop-color="#cf2416" />
                </linearGradient>
                <linearGradient id="cd-body" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#f44a3a" />
                  <stop offset="0.55" stop-color="#e12d1e" />
                  <stop offset="1" stop-color="#b81b0f" />
                </linearGradient>
                <linearGradient id="cd-handle" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#ff7e6f" />
                  <stop offset="1" stop-color="#d92a1b" />
                </linearGradient>
              </defs>

              <rect x="42" y="6" width="36" height="20" rx="10" fill="url(#cd-handle)" />

              <g transform="rotate(-4 60 34)">
                <rect x="10" y="20" width="100" height="22" rx="11" fill="url(#cd-lid)" />
                <rect x="18" y="24" width="84" height="5" rx="2.5" fill="#fff" opacity="0.28" />
              </g>

              <path
                d="M24 46h72l-8 70a10 10 0 0 1-10 9H42a10 10 0 0 1-10-9z"
                fill="url(#cd-body)"
              />

              <g stroke="#8f1206" stroke-width="7" stroke-linecap="round" opacity="0.85">
                <line x1="40" y1="62" x2="40" y2="106" />
                <line x1="53.5" y1="62" x2="53.5" y2="106" />
                <line x1="67" y1="62" x2="67" y2="106" />
                <line x1="80.5" y1="62" x2="80.5" y2="106" />
              </g>
              <g stroke="#ff7a6b" stroke-width="2.4" stroke-linecap="round" opacity="0.5">
                <line x1="38" y1="60" x2="38" y2="108" />
                <line x1="51.5" y1="60" x2="51.5" y2="108" />
                <line x1="65" y1="60" x2="65" y2="108" />
                <line x1="78.5" y1="60" x2="78.5" y2="108" />
              </g>
            </svg>

            <h2 id="cd-title">{{ s.title }}</h2>
            <p id="cd-msg">{{ s.message }}</p>

            <div class="actions">
              <button type="button" class="btn danger" (click)="svc.close(true)">Xóa</button>
              <button type="button" class="btn light" (click)="svc.close(false)">Hủy</button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
  styleUrl: './confirm-dialog.component.css',
})
export class ConfirmDialogComponent {
  protected readonly svc = inject(ConfirmDialogService);
  private readonly frame = viewChild<ElementRef<HTMLDivElement>>('frame');

  constructor() {
    // Đưa focus vào chính hộp thoại (không viền quanh nút) để Esc + Tab hoạt động.
    effect(() => {
      if (this.svc.state()) {
        queueMicrotask(() => this.frame()?.nativeElement.focus());
      }
    });
  }

  @HostListener('document:keydown.escape')
  protected onEsc(): void {
    if (this.svc.state()) this.svc.close(false);
  }
}
