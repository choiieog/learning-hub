import { Injectable, signal } from '@angular/core';

export interface AddSubjectOptions {
  title?: string;
  subtitle?: string;
  confirmText?: string;
  cancelText?: string;
  codePlaceholder?: string;
  namePlaceholder?: string;
  /** Danh sách mã môn đã có, dùng để báo trùng */
  existingCodes?: string[];
}

export interface AddSubjectState extends Required<Omit<AddSubjectOptions, 'existingCodes'>> {
  existingCodes: string[];
}

export interface AddSubjectResult {
  code: string;
  name: string;
}

export const CODE_RE = /^[A-Z0-9]{2,20}$/;
export const CODE_RULE_MESSAGE = 'Mã môn 2–20 ký tự, chỉ gồm chữ và số';
export const CODE_DUPLICATE_MESSAGE = 'Mã môn này đã tồn tại';
export const NAME_RULE_MESSAGE = 'Tên môn học ít nhất 3 ký tự';

/**
 * Điều khiển hộp thoại "Thêm môn học": `open()` mở và trả Promise kết quả (null nếu huỷ).
 * Việc nhập liệu + kiểm tra hợp lệ do form trong AddSubjectDialogComponent đảm nhiệm.
 */
@Injectable({ providedIn: 'root' })
export class AddSubjectDialogService {
  readonly state = signal<AddSubjectState | null>(null);
  private resolver?: (r: AddSubjectResult | null) => void;

  open(options: AddSubjectOptions = {}): Promise<AddSubjectResult | null> {
    this.resolver?.(null);

    this.state.set({
      title: options.title ?? 'Thêm môn học',
      subtitle: options.subtitle ?? 'Bổ sung môn học vào hệ thống',
      confirmText: options.confirmText ?? 'Thêm vào danh mục',
      cancelText: options.cancelText ?? 'Huỷ',
      codePlaceholder: options.codePlaceholder ?? 'INT2204',
      namePlaceholder: options.namePlaceholder ?? 'Lập trình hướng đối tượng',
      existingCodes: (options.existingCodes ?? []).map((c) => c.toUpperCase()),
    });
    return new Promise((resolve) => (this.resolver = resolve));
  }

  /** Gọi khi form hợp lệ: đóng hộp thoại và trả kết quả. */
  confirm(result: AddSubjectResult): void {
    this.finish(result);
  }

  cancel(): void {
    this.finish(null);
  }

  private finish(r: AddSubjectResult | null): void {
    this.state.set(null);
    this.resolver?.(r);
    this.resolver = undefined;
  }
}