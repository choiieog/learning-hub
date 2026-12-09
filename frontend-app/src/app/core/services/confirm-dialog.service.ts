import { Injectable, signal } from '@angular/core';

/** Câu mô tả cố định cho mọi popup xác nhận xoá. */
export const CONFIRM_DELETE_MESSAGE =
  'Dữ liệu sẽ bị xóa vĩnh viễn và không thể khôi phục. Bạn có chắc chắn muốn tiếp tục?';

export interface ConfirmOptions {
  /** Tên đối tượng cần xóa, vd: tên tài liệu. Dùng để tự tạo tiêu đề. */
  itemName?: string;
  title?: string;
}

export interface ConfirmState {
  title: string;
  message: string;
}

/** Mở popup xác nhận xoá ở bất kỳ đâu; popup thật do `ConfirmDialogComponent` vẽ một lần ở `App`. */
@Injectable({ providedIn: 'root' })
export class ConfirmDialogService {
  readonly state = signal<ConfirmState | null>(null);
  private resolver?: (result: boolean) => void;

  /** Mở popup xác nhận xóa. Trả về true nếu người dùng bấm "Xóa". */
  confirm(options: ConfirmOptions = {}): Promise<boolean> {
    this.resolver?.(false); // đóng popup cũ nếu còn mở

    this.state.set({
      title: options.title ?? (options.itemName ? `Xóa “${options.itemName}”?` : 'Xác nhận xóa?'),
      message: CONFIRM_DELETE_MESSAGE,
    });

    return new Promise<boolean>((resolve) => (this.resolver = resolve));
  }

  close(result: boolean): void {
    this.state.set(null);
    this.resolver?.(result);
    this.resolver = undefined;
  }
}
