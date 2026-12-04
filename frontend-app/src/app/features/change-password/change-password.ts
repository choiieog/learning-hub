import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { getApiErrorMessages } from '../../core/utils/api-error.util';
import { passwordValidators } from '../../core/validators/password.validator';
import { PasswordStrength } from '../../shared/components/password-strength/password-strength';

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
 * Đổi mật khẩu.
 *
 * Backend (PATCH /api/auth/password) kiểm mật khẩu cũ, từ chối mật khẩu mới trùng mật khẩu cũ
 * rồi cấp lại token cho phiên hiện tại: các thiết bị khác bị đăng xuất nhưng người vừa đổi
 * mật khẩu tiếp tục dùng bình thường, không phải đăng nhập lại.
 */
@Component({
  selector: 'app-change-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, PasswordStrength],
  templateUrl: './change-password.html',
  styleUrl: './change-password.css',
})
export class ChangePassword {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly toasts = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly submitting = signal(false);

  /** Hiện/ẩn từng ô mật khẩu. */
  protected readonly visible = signal({
    currentPassword: false,
    newPassword: false,
    confirmPassword: false,
  });
  /** Giá trị mới nhất để vẽ thanh độ mạnh và dấu khớp, không cần subscribe form. */
  protected readonly newPasswordValue = signal('');
  protected readonly confirmPasswordValue = signal('');

  protected readonly passwordsMatch = computed(() => {
    const confirm = this.confirmPasswordValue();

    return confirm.length > 0 && confirm === this.newPasswordValue();
  });

  protected onNewPasswordInput(event: Event): void {
    this.newPasswordValue.set((event.target as HTMLInputElement).value);
  }

  protected onConfirmPasswordInput(event: Event): void {
    this.confirmPasswordValue.set((event.target as HTMLInputElement).value);
  }

  protected toggleVisibility(control: 'currentPassword' | 'newPassword' | 'confirmPassword'): void {
    this.visible.update((state) => ({ ...state, [control]: !state[control] }));
  }

  protected readonly form = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: ['', passwordValidators],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordMatchValidator },
  );

  protected showError(control: 'currentPassword' | 'newPassword' | 'confirmPassword'): boolean {
    const field = this.form.controls[control];
    if (field.touched && field.invalid) {
      return true;
    }

    // Lỗi "không khớp" gắn ở cấp form, hiện dưới ô nhập lại.
    return (
      control === 'confirmPassword' &&
      this.form.controls.confirmPassword.touched &&
      this.form.hasError('passwordMismatch')
    );
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);

    const { currentPassword, newPassword } = this.form.getRawValue();

    this.auth
      .changePassword({ currentPassword, newPassword })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.submitting.set(false);
          // Backend cấp lại token cho phiên hiện tại → không phải đăng nhập lại.
          this.auth.setSession({ accessToken: result.accessToken, user: result.user });
          this.form.reset();
          this.newPasswordValue.set('');
          this.confirmPasswordValue.set('');
          this.toasts.success(result.message);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }
}
