import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { RegisterPayload } from '../../../core/models';
import { AuthService } from '../../../core/services/auth.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { passwordValidators } from '../../../core/validators/password.validator';
import { AUTH_FORM } from '../../../shared/components/auth-form';
import { PasswordStrength } from '../../../shared/components/password-strength/password-strength';

/** Số giây chờ giữa hai lần gửi lại email xác thực — nên khớp giới hạn của backend. */
const RESEND_COOLDOWN_SECONDS = 60;

/** Cross-field check: the confirmation must equal the password. */
function passwordsMatch(group: AbstractControl): ValidationErrors | null {
  const password = group.get('password')?.value;
  const confirmPassword = group.get('confirmPassword')?.value;

  return password === confirmPassword ? null : { passwordMismatch: true };
}

/**
 * Registration form. The account is created unverified, so success shows a
 * "check your inbox" panel (with resend) instead of logging the user in.
 */
@Component({
  selector: 'app-register',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, PasswordStrength, AUTH_FORM],
  templateUrl: './register.html',
  styleUrl: './register.css',
})
export class Register {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private cooldownTimer: ReturnType<typeof setInterval> | undefined;

  protected readonly form = this.fb.nonNullable.group(
    {
      fullName: ['', [Validators.required, Validators.maxLength(120)]],
      email: ['', [Validators.required, Validators.email]],
      password: ['', passwordValidators],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );

  /** Giá trị ô mật khẩu để thanh độ mạnh cập nhật ngay khi gõ. */
  protected readonly passwordValue = toSignal(this.form.controls.password.valueChanges, {
    initialValue: '',
  });

  protected readonly submitting = signal(false);
  protected readonly errorMessages = signal<string[]>([]);
  /** Mở/đóng khung lỗi; nội dung giữ nguyên cho tới khi khung thu lại xong. */
  protected readonly errorOpen = signal(false);
  protected readonly registeredEmail = signal<string | null>(null);
  protected readonly resending = signal(false);
  protected readonly resendMessage = signal<string | null>(null);
  protected readonly resendError = signal<string | null>(null);
  /** Số giây còn lại trước khi được gửi lại email (0 = gửi được). */
  protected readonly cooldown = signal(0);

  protected readonly resendLabel = computed(() =>
    this.cooldown() > 0 ? `Gửi lại sau ${this.cooldown()} giây` : 'Gửi lại email xác thực',
  );

  constructor() {
    this.destroyRef.onDestroy(() => this.stopCooldown());
  }

  protected showMismatch(): boolean {
    const confirm = this.form.controls.confirmPassword;
    return confirm.touched && this.form.hasError('passwordMismatch');
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const value = this.form.getRawValue();

    const payload: RegisterPayload = {
      email: value.email.trim(),
      password: value.password,
      fullName: value.fullName.trim(),
    };

    this.submitting.set(true);
    this.errorOpen.set(false);

    this.auth.register(payload).subscribe({
      next: () => {
        this.submitting.set(false);
        this.registeredEmail.set(payload.email);
        this.startCooldown();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.errorMessages.set(getApiErrorMessages(error));
        this.errorOpen.set(true);
      },
    });
  }

  protected resend(): void {
    const email = this.registeredEmail();

    if (!email || this.resending() || this.cooldown() > 0) {
      return;
    }

    this.resending.set(true);

    this.auth.resendVerification(email).subscribe({
      next: (result) => {
        this.resending.set(false);
        this.resendError.set(null);
        this.resendMessage.set(result.message);
        this.startCooldown();
      },
      error: (error: unknown) => {
        this.resending.set(false);
        this.resendMessage.set(null);
        this.resendError.set(getApiErrorMessages(error)[0]);
      },
    });
  }

  private startCooldown(): void {
    this.stopCooldown();
    this.cooldown.set(RESEND_COOLDOWN_SECONDS);

    this.cooldownTimer = setInterval(() => {
      const next = this.cooldown() - 1;
      this.cooldown.set(next);

      if (next <= 0) {
        this.stopCooldown();
      }
    }, 1000);
  }

  private stopCooldown(): void {
    if (this.cooldownTimer !== undefined) {
      clearInterval(this.cooldownTimer);
      this.cooldownTimer = undefined;
    }
  }
}