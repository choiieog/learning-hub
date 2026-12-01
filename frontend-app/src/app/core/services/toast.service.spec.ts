import { ToastService } from './toast.service';

describe('ToastService', () => {
  let toasts: ToastService;

  beforeEach(() => {
    vi.useFakeTimers();
    toasts = new ToastService();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('thay thế toast cũ khi lặp lại cùng nội dung', () => {
    toasts.success('Đã đổi khung avatar.');
    const first = toasts.toasts()[0];
    toasts.success('Đã đổi khung avatar.');

    expect(toasts.toasts()).toHaveLength(1);
    expect(toasts.toasts()[0].message).toBe('Đã đổi khung avatar.');
    expect(toasts.toasts()[0].id).not.toBe(first.id);
  });

  it('giữ lại toast khác nội dung và giữ đúng thứ tự', () => {
    toasts.success('Đã đổi khung avatar.');
    toasts.success('Đã lưu hồ sơ.');
    toasts.success('Đã đổi khung avatar.');

    expect(toasts.toasts().map((toast) => toast.message)).toEqual([
      'Đã đổi khung avatar.',
      'Đã lưu hồ sơ.',
    ]);
  });

  it('errorFrom gộp các message API thành một toast và bỏ message rỗng', () => {
    toasts.errorFrom(['Mật khẩu hiện tại không đúng.', '']);

    expect(toasts.toasts()).toHaveLength(1);
    expect(toasts.toasts()[0].tone).toBe('error');
    expect(toasts.toasts()[0].message).toBe('Mật khẩu hiện tại không đúng.');
  });

  it('errorFrom không tạo toast khi không có message', () => {
    toasts.errorFrom([]);

    expect(toasts.toasts()).toHaveLength(0);
  });

  it('chỉ thay thế khi trùng cả nội dung lẫn loại', () => {
    toasts.success('Máy chủ gặp lỗi.');
    toasts.error('Máy chủ gặp lỗi.');

    expect(toasts.toasts()).toHaveLength(2);
  });

  it('tự biến mất sau thời gian sống, tính lại từ lúc thay thế', () => {
    toasts.success('Đã đổi khung avatar.', 4000);
    vi.advanceTimersByTime(3000);
    toasts.success('Đã đổi khung avatar.', 4000);
    vi.advanceTimersByTime(3000);

    expect(toasts.toasts()).toHaveLength(1);

    vi.advanceTimersByTime(1000);
    expect(toasts.toasts()).toHaveLength(0);
  });

  it('đóng sớm thì không còn toast', () => {
    toasts.error('Mất kết nối.');
    toasts.dismiss(toasts.toasts()[0].id);

    expect(toasts.toasts()).toHaveLength(0);
  });
});
