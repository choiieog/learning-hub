import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { getApiErrorCode, getApiErrorMessages } from '../../../core/utils/api-error.util';
import { AUTH_FORM, createAuthNotice } from '../../../shared/components/auth-form';

/**
 * Login form.
 * - 403 EMAIL_NOT_VERIFIED → offers a "gửi lại email xác thực" action;
 * - honours the `redirect` query param set by authGuard;
 * - admins land on /admin/dashboard, students on /dashboard.
 */
@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, AUTH_FORM],
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  protected readonly submitting = signal(false);
  protected readonly errorMessages = signal<string[]>([]);
  /** Mở/đóng khung lỗi; nội dung giữ nguyên cho tới khi khung thu lại xong. */
  protected readonly errorOpen = signal(false);
  protected readonly requiresVerification = signal(false);
  protected readonly resending = signal(false);
  /** Kết quả gửi lại email: khung xanh/đỏ nằm ngay dưới khung "chưa xác thực". */
  protected readonly resendNotice = createAuthNotice();

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.errorOpen.set(false);
    this.requiresVerification.set(false);
    this.resendNotice.hide();

    this.auth.login(this.form.getRawValue()).subscribe({
      next: (session) => {
        this.submitting.set(false);

        const redirect = this.route.snapshot.queryParamMap.get('redirect');
        const fallback = session.user.role === 'ADMIN' ? '/admin/dashboard' : '/dashboard';
        const target = redirect?.startsWith('/') ? redirect : fallback;

        void this.router.navigateByUrl(target);
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        const code = getApiErrorCode(error);
        this.requiresVerification.set(code === 'EMAIL_NOT_VERIFIED');

        // The verification panel below already says the account is unverified,
        // so a red alert with the same sentence would only duplicate it.
        if (code !== 'EMAIL_NOT_VERIFIED') {
          this.showErrors(getApiErrorMessages(error));
        }
      },
    });
  }

  protected resend(): void {
    const email = this.form.controls.email.value.trim();

    if (!email) {
      this.form.controls.email.markAsTouched();
      return;
    }

    if (this.resending()) {
      return;
    }

    // Thu khung kết quả cũ ngay khi bấm; khung mới chỉ mở sau khi khung cũ thu xong.
    this.resending.set(true);
    this.resendNotice.hide();

    this.auth.resendVerification(email).subscribe({
      next: (result) => {
        this.resending.set(false);
        this.resendNotice.show(result.message, 'success');
      },
      error: (error: unknown) => {
        this.resending.set(false);
        this.resendNotice.show(
          getApiErrorMessages(error)[0] ?? 'Không gửi lại được email, thử lại sau.',
          'error',
        );
      },
    });
  }

  private showErrors(messages: string[]): void {
    this.errorMessages.set(messages);
    this.errorOpen.set(messages.length > 0);
  }
}