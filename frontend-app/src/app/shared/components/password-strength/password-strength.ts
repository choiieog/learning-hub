import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../../core/validators/password.validator';

/**
 * Thanh độ mạnh mật khẩu + checklist rule, dùng chung cho đăng ký và đổi mật khẩu.
 *
 * Chỉ hiển thị: nhận giá trị ô mật khẩu qua `value` và không giữ state riêng, nên mỗi trang
 * tự quyết định lưu giá trị thế nào. Rule hiển thị lấy từ `password.validator` để không lệch
 * với validator của form và backend.
 */
@Component({
  selector: 'app-password-strength',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './password-strength.html',
  styleUrl: './password-strength.css',
})
export class PasswordStrength {
  readonly value = input('');

  protected readonly minLength = PASSWORD_MIN_LENGTH;
  protected readonly maxLength = PASSWORD_MAX_LENGTH;

  protected readonly checks = computed(() => {
    const value = this.value();

    return {
      length: value.length >= PASSWORD_MIN_LENGTH && value.length <= PASSWORD_MAX_LENGTH,
      letter: /[A-Za-z]/.test(value),
      digit: /\d/.test(value),
      // Điểm cộng: mật khẩu dài khó đoán hơn, nhưng không bắt buộc để submit.
      long: value.length >= 12,
    };
  });

  /** 0–4 điểm → nhãn + phần trăm thanh. */
  protected readonly strength = computed(() => {
    const checks = this.checks();
    const score = [checks.length, checks.letter, checks.digit, checks.long].filter(Boolean).length;
    const labels = ['Chưa nhập', 'Yếu', 'Trung bình', 'Khá', 'Mạnh'];

    return { score, percent: score * 25, label: labels[score] };
  });
}
