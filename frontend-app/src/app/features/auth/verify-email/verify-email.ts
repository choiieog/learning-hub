import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { AUTH_FORM, createAuthNotice } from '../../../shared/components/auth-form';

type VerificationStatus = 'verifying' | 'success' | 'error';

/**
 * Landing page of the verification link (`/auth/verify-email?token=...`).
 * The token is verified automatically on load; when it is missing, expired or
 * already used, the user can request a new link with their email.
 */
@Component({
  selector: 'app-verify-email',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, AUTH_FORM],
  templateUrl: './verify-email.html',
  styleUrl: './verify-email.css',
})
export class VerifyEmail implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);

  /** Filled by withComponentInputBinding() from the `?token=` query param. */
  readonly token = input<string>();

  protected readonly status = signal<VerificationStatus>('verifying');
  protected readonly message = signal('Xác thực email thành công');
  protected readonly resending = signal(false);
  /** Khung thông báo duy nhất của màn lỗi: lý do link không dùng được, rồi tới kết quả gửi lại. */
  protected readonly notice = createAuthNotice();

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  ngOnInit(): void {
    const token = this.token()?.trim();

    if (!token) {
      this.status.set('error');
      this.notice.show('Link xác thực thiếu token. Nhập email để nhận link mới.', 'error');
      return;
    }

    this.auth.verifyEmail(token).subscribe({
      next: (result) => {
        this.message.set(result.message);
        this.status.set('success');
      },
      error: (error: unknown) => {
        this.notice.show(getApiErrorMessages(error).join(' '), 'error');
        this.status.set('error');
      },
    });
  }

  protected resend(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    if (this.resending()) {
      return;
    }

    // Thu khung cũ ngay khi bấm; khung kết quả mới chỉ mở sau khi khung cũ thu xong.
    this.resending.set(true);
    this.notice.hide();

    this.auth.resendVerification(this.form.getRawValue().email.trim()).subscribe({
      next: (result) => {
        this.resending.set(false);
        this.notice.show(result.message, 'success');
      },
      error: (error: unknown) => {
        this.resending.set(false);
        this.notice.show(getApiErrorMessages(error).join(' '), 'error');
      },
    });
  }
}