import { Injectable, signal } from '@angular/core';

export interface DeleteDialogOptions {
  /** Tên tài liệu / đối tượng, hiện dưới tiêu đề */
  itemName?: string;
  title?: string;
  reasonLabel?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  /** Bắt buộc nhập lý do (mặc định: true) */
  requireReason?: boolean;
  minLength?: number;
  maxLength?: number;
  /** Chữ điền sẵn vào ô lý do (người dùng sửa hoặc bổ sung được). */
  initialReason?: string;
}

export interface DeleteDialogState
  extends Required<Omit<DeleteDialogOptions, 'itemName' | 'initialReason'>> {
  itemName: string;
}

export interface DeleteDialogResult {
  reason: string;
}

/** Popup xoá kèm lý do gửi cho tác giả; popup thật do `DeleteDialogComponent` vẽ một lần ở `App`. */
@Injectable({ providedIn: 'root' })
export class DeleteDialogService {
  readonly state = signal<DeleteDialogState | null>(null);
  readonly reason = signal('');
  private resolver?: (result: DeleteDialogResult | null) => void;

  /**
   * Mở popup xóa. Trả về `{ reason }` nếu người dùng xác nhận,
   * hoặc `null` nếu hủy / đóng popup.
   */
  open(options: DeleteDialogOptions = {}): Promise<DeleteDialogResult | null> {
    this.resolver?.(null); // đóng popup cũ nếu còn mở
    const maxLength = options.maxLength ?? 500;
    this.reason.set((options.initialReason ?? '').slice(0, maxLength).trim());

    this.state.set({
      itemName: options.itemName ?? '',
      title: options.title ?? 'Xóa tài liệu',
      reasonLabel: options.reasonLabel ?? 'Lý do gửi cho tác giả',
      placeholder:
        options.placeholder ??
        'Ví dụ: File PDF bị mờ, không đọc được nội dung. Vui lòng tải lại bản rõ hơn.',
      confirmText: options.confirmText ?? 'Xóa tài liệu',
      cancelText: options.cancelText ?? 'Huỷ',
      requireReason: options.requireReason ?? true,
      minLength: options.minLength ?? 10,
      maxLength,
    });

    return new Promise<DeleteDialogResult | null>((resolve) => (this.resolver = resolve));
  }

  confirm(): void {
    this.finish({ reason: this.reason().trim() });
  }

  cancel(): void {
    this.finish(null);
  }

  private finish(result: DeleteDialogResult | null): void {
    this.state.set(null);
    this.resolver?.(result);
    this.resolver = undefined;
  }
}
