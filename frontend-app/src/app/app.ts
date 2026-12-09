import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  viewChild,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastService } from './core/services/toast.service';
import { AddSubjectDialogComponent } from './shared/ui/add-subject-dialog/add-subject-dialog.component';
import { ConfirmDialogComponent } from './shared/ui/confirm-dialog/confirm-dialog.component';
import { DeleteDialogComponent } from './shared/ui/delete-dialog/delete-dialog.component';

/**
 * Component gốc — router-outlet (layout do từng khu vực route quyết định) + toast nổi dùng chung.
 *
 * Toast nằm ở góc dưới bên phải, trượt lên khi xuất hiện, có thanh chạy ngược thời gian đúng bằng
 * thời gian sống của nó rồi tự biến mất (thời gian do `ToastService` quyết định).
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, ConfirmDialogComponent, DeleteDialogComponent, AddSubjectDialogComponent],
  template: `
    <router-outlet />

    <!-- Popup xác nhận xoá dùng chung, mở qua ConfirmDialogService. -->
    <app-confirm-dialog />

    <!-- Popup xoá kèm lý do gửi cho tác giả, mở qua DeleteDialogService. -->
    <app-delete-dialog />

    <!-- Popup thêm môn học, mở qua AddSubjectDialogService. -->
    <app-add-subject-dialog />

    <div #toastStack class="toast-stack" aria-live="polite">
      @for (toast of toasts.toasts(); track toast.id) {
        <div
          class="toast"
          [class.toast--error]="toast.tone === 'error'"
          [attr.role]="toast.tone === 'error' ? 'alert' : 'status'"
        >
          <span class="toast__icon" aria-hidden="true">
            @if (toast.tone === 'error') {
              <svg viewBox="0 0 20 20" fill="none" class="h-[15px] w-[15px]">
                <path d="M10 6v5.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
                <circle cx="10" cy="14.4" r="0.9" fill="currentColor" />
                <circle cx="10" cy="10" r="7.2" stroke="currentColor" stroke-width="1.5" />
              </svg>
            } @else {
              <svg viewBox="0 0 20 20" fill="none" class="h-[15px] w-[15px]">
                <path
                  d="m5 10.5 3.3 3.3L15 6.6"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            }
          </span>

          <div class="toast__body">
            <p class="toast__title">{{ toast.tone === 'error' ? 'Có lỗi' : 'Thành công' }}</p>
            <p class="toast__message">{{ toast.message }}</p>
          </div>

          <button
            type="button"
            class="toast__close"
            style="cursor: pointer;"
            aria-label="Đóng thông báo"
            (click)="toasts.dismiss(toast.id)"
          >
            <svg viewBox="0 0 20 20" fill="none" class="h-3.5 w-3.5" aria-hidden="true">
              <path d="m5.5 5.5 9 9m0-9-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </button>

          <!-- Thanh đếm ngược: chạy từ đầy về rỗng đúng bằng thời gian sống của toast. -->
          <span
            class="toast__progress"
            aria-hidden="true"
            [style.animation-duration.ms]="toast.duration"
          ></span>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .toast-stack {
        position: fixed;
        z-index: 60;
        right: 16px;
        bottom: 16px;
        display: flex;
        width: min(360px, calc(100vw - 32px));
        flex-direction: column;
        gap: 10px;
        pointer-events: none;
      }

      .toast {
        position: relative;
        display: flex;
        overflow: hidden;
        align-items: flex-start;
        gap: 10px;
        border: 1px solid var(--color-line);
        border-radius: 14px;
        background: #fff;
        padding: 12px 12px 14px;
        box-shadow: 0 22px 45px -26px rgb(14 42 50 / 55%);
        pointer-events: auto;
        animation: toast-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }

      .toast--error {
        border-color: var(--color-danger-line);
        background: var(--color-danger-soft);
      }

      .toast__icon {
        display: grid;
        width: 26px;
        height: 26px;
        flex: none;
        place-items: center;
        border-radius: 999px;
        background: var(--color-foam);
        color: var(--color-tide-deep);
      }

      .toast--error .toast__icon {
        background: #fff;
        color: var(--color-danger);
      }

      .toast__body {
        min-width: 0;
        flex: 1;
        padding-top: 1px;
      }

      .toast__title {
        color: var(--color-ink);
        font-size: 12.5px;
        font-weight: 600;
        line-height: 1.35;
      }

      .toast--error .toast__title {
        color: var(--color-danger);
      }

      .toast__message {
        margin-top: 2px;
        overflow-wrap: anywhere;
        color: var(--color-ink-soft);
        font-size: 12px;
        line-height: 1.5;
      }

      .toast__close {
        display: grid;
        width: 22px;
        height: 22px;
        flex: none;
        place-items: center;
        border-radius: 7px;
        color: var(--color-muted);
        transition:
          background-color 160ms ease,
          color 160ms ease;
      }

      .toast__close:hover {
        background: var(--color-wash);
        color: var(--color-ink);
      }

      .toast__progress {
        position: absolute;
        bottom: 0;
        left: 0;
        height: 3px;
        width: 100%;
        background: linear-gradient(90deg, var(--color-marine), var(--color-tide));
        transform-origin: left;
        animation-name: toast-countdown;
        animation-timing-function: linear;
        animation-fill-mode: forwards;
      }

      .toast--error .toast__progress {
        background: var(--color-danger);
      }

      @keyframes toast-in {
        from {
          opacity: 0;
          transform: translateY(14px) scale(0.98);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      @keyframes toast-countdown {
        from {
          transform: scaleX(1);
        }
        to {
          transform: scaleX(0);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .toast {
          animation: none;
        }

        .toast__close {
          transition: none;
        }
      }
    `,
  ],
})
export class App {
  protected readonly toasts = inject(ToastService);
  private readonly stack = viewChild<ElementRef<HTMLElement>>('toastStack');

  constructor() {
    const destroyRef = inject(DestroyRef);
    const root = document.documentElement;

    // Toast xếp chồng lên nhau từ góc dưới phải, cao bao nhiêu cũng được. FAB/panel của trợ lý AI
    // đọc biến `--toast-stack-height` (đặt trên <html>) để luôn nằm trên toàn bộ chồng toast,
    // không chỉ chừa chỗ cho một toast.
    afterNextRender(() => {
      const element = this.stack()?.nativeElement;

      if (!element || typeof ResizeObserver === 'undefined') {
        return;
      }

      const publish = (): void => {
        const height =
          element.childElementCount > 0
            ? element.getBoundingClientRect().height
            : 0;

        root.style.setProperty('--toast-stack-height', `${Math.ceil(height)}px`);
      };

      const observer = new ResizeObserver(publish);
      observer.observe(element);
      publish();

      destroyRef.onDestroy(() => {
        observer.disconnect();
        root.style.removeProperty('--toast-stack-height');
      });
    });
  }
}
