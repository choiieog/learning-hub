import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { passwordValidators } from '../../../core/validators/password.validator';
import { AUTH_FORM } from '../../../shared/components/auth-form';
import { PasswordStrength } from '../../../shared/components/password-strength/password-strength';

/** `confirmPassword` phải trùng `newPassword`. */
function passwordMatchValidator(group: AbstractControl): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value;
  const confirmPassword = group.get('confirmPassword')?.value;

  if (!confirmPassword) {
    return null;
  }

  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

/**
 * Trang đích của link trong email (`/auth/reset-password?token=...`).
 *
 * Token dùng một lần, hạn 1 giờ; đặt lại thành công thì backend thu hồi mọi phiên
 * nên người dùng phải đăng nhập lại bằng mật khẩu mới.
 */
@Component({
  selector: 'app-reset-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, PasswordStrength, AUTH_FORM],
  templateUrl: './reset-password.html',
  styleUrl: './reset-password.css',
})
export class ResetPassword {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);

  /** Filled by withComponentInputBinding() from the `?token=` query param. */
  readonly token = input<string>();

  protected readonly submitting = signal(false);
  protected readonly errors = signal<string[]>([]);
  /** Mở/đóng khung lỗi; nội dung giữ nguyên cho tới khi khung thu lại xong. */
  protected readonly errorOpen = signal(false);
  protected readonly successMessage = signal<string | null>(null);

  protected readonly form = this.fb.nonNullable.group(
    {
      newPassword: ['', passwordValidators],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordMatchValidator },
  );

  /** Giá trị ô mật khẩu mới để thanh độ mạnh cập nhật ngay khi gõ. */
  protected readonly passwordValue = toSignal(this.form.controls.newPassword.valueChanges, {
    initialValue: '',
  });

  /** Ô nhập lại: lỗi khi bỏ trống hoặc không khớp mật khẩu mới (ô còn lại tự xử lý). */
  protected showError(control: 'confirmPassword'): boolean {
    const field = this.form.controls[control];
    return field.touched && (field.invalid || this.form.hasError('passwordMismatch'));
  }

  protected submit(): void {
    const token = this.token()?.trim();
    if (!token) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.errorOpen.set(false);

    this.auth.resetPassword({ token, newPassword: this.form.controls.newPassword.value }).subscribe({
      next: (result) => {
        this.submitting.set(false);
        this.form.reset();
        this.successMessage.set(result.message);
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.errors.set(getApiErrorMessages(error));
        this.errorOpen.set(true);
      },
    });
  }
}