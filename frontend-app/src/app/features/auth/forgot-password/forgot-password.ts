import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { AUTH_FORM } from '../../../shared/components/auth-form';

/** Hộp thư web theo tên miền email; không có trong danh sách thì mở ứng dụng thư mặc định (`mailto:`). */
const WEB_INBOXES: Record<string, string> = {
  'gmail.com': 'https://mail.google.com',
  'googlemail.com': 'https://mail.google.com',
  'outlook.com': 'https://outlook.live.com/mail',
  'hotmail.com': 'https://outlook.live.com/mail',
  'live.com': 'https://outlook.live.com/mail',
  'msn.com': 'https://outlook.live.com/mail',
  'yahoo.com': 'https://mail.yahoo.com',
  'icloud.com': 'https://www.icloud.com/mail',
  'me.com': 'https://www.icloud.com/mail',
};

/**
 * Yêu cầu link đặt lại mật khẩu (`/auth/forgot-password`).
 *
 * Backend luôn trả cùng một message dù email có tồn tại hay không (chống dò tài khoản),
 * nên trang chỉ hiển thị message đó thay vì báo "email không tồn tại".
 */
@Component({
  selector: 'app-forgot-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, AUTH_FORM],
  templateUrl: './forgot-password.html',
  styleUrl: './forgot-password.css',
})
export class ForgotPassword {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  protected readonly submitting = signal(false);
  /** Nội dung lỗi được giữ lại cho tới khi khung thu xong (xem `errorOpen`). */
  protected readonly errors = signal<string[]>([]);
  protected readonly errorOpen = signal(false);
  protected readonly sentMessage = signal<string | null>(null);
  /** Email đã dùng để yêu cầu link — hiển thị lại ở màn "kiểm tra hộp thư". */
  protected readonly sentEmail = signal('');

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.errorOpen.set(false);

    this.auth.forgotPassword(this.form.controls.email.value.trim()).subscribe({
      next: (result) => {
        this.submitting.set(false);
        this.sentEmail.set(this.form.controls.email.value.trim());
        this.sentMessage.set(result.message);
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.errors.set(getApiErrorMessages(error));
        this.errorOpen.set(true);
      },
    });
  }

  /** Quay lại form để nhập email khác (giữ nguyên giá trị đã nhập). */
  protected useAnotherEmail(): void {
    this.sentMessage.set(null);
  }

  /** Mở hộp thư của email vừa nhập (web theo nhà cung cấp, hoặc ứng dụng thư mặc định). */
  protected openMailApp(): void {
    const domain = this.form.controls.email.value.trim().toLowerCase().split('@')[1] ?? '';
    const url = WEB_INBOXES[domain];

    if (url) {
      window.open(url, '_blank', 'noopener');
    } else {
      window.location.href = 'mailto:';
    }
  }
}