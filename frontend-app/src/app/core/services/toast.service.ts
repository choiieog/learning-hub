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
 * Lỗi 4xx vẫn do từng page hiển thị cạnh form vì cần ngữ cảnh.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly items = signal<Toast[]>([]);
  private nextId = 1;

  readonly toasts = this.items.asReadonly();

  success(message: string, duration = SUCCESS_TTL_MS): void {
    this.push(message, 'success', duration);
  }

  error(message: string, duration = ERROR_TTL_MS): void {
    this.push(message, 'error', duration);
  }

  dismiss(id: number): void {
    this.items.update((current) => current.filter((toast) => toast.id !== id));
  }

  private push(message: string, tone: ToastTone, duration: number): void {
    const toast: Toast = { id: this.nextId++, message, tone, duration };

    this.items.update((current) => [...current, toast]);
    setTimeout(() => this.dismiss(toast.id), duration);
  }
}
