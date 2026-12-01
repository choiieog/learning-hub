import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'error';

export interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  /** Thời gian sống (ms) — thanh đếm ngược trên toast chạy đúng bằng khoảng này. */
  duration: number;
}

const SUCCESS_TTL_MS = 4000;
const ERROR_TTL_MS = 6000;

/**
 * Thông báo nổi ở góc dưới bên phải: xác nhận thao tác đã xong (đổi khung, lưu hồ sơ…) và lỗi
 * không gắn với form nào (mất kết nối, 5xx). Mỗi toast tự đếm ngược rồi biến mất.
 *
 * Cùng nội dung + cùng loại thì không chồng thêm: toast mới thay thế đúng vị trí toast cũ và đếm
 * ngược lại từ đầu, nên bấm liên tục (đổi khung avatar…) không sinh ra một chồng thông báo giống nhau.
 * Lỗi 4xx vẫn do từng page hiển thị cạnh form vì cần ngữ cảnh.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly items = signal<Toast[]>([]);
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private nextId = 1;

  readonly toasts = this.items.asReadonly();

  success(message: string, duration = SUCCESS_TTL_MS): void {
    this.push(message, 'success', duration);
  }

  error(message: string, duration = ERROR_TTL_MS): void {
    this.push(message, 'error', duration);
  }

  /** Lỗi từ API (mảng message) → một toast gộp, bỏ message rỗng. */
  errorFrom(messages: string[], duration = ERROR_TTL_MS): void {
    const text = messages.filter(Boolean).join(' ');

    if (text) {
      this.error(text, duration);
    }
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.items.update((current) => current.filter((toast) => toast.id !== id));
  }

  private push(message: string, tone: ToastTone, duration: number): void {
    const toast: Toast = { id: this.nextId++, message, tone, duration };
    const current = this.items();
    const duplicate = current.findIndex((item) => item.tone === tone && item.message === message);

    if (duplicate === -1) {
      this.items.set([...current, toast]);
    } else {
      // Thay tại chỗ: id mới để DOM dựng lại và thanh đếm ngược chạy lại từ đầu.
      this.clearTimer(current[duplicate].id);
      const next = [...current];
      next[duplicate] = toast;
      this.items.set(next);
    }

    this.timers.set(
      toast.id,
      setTimeout(() => this.dismiss(toast.id), duration),
    );
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);

    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }
}
