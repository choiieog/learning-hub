import {
  AfterContentInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ViewEncapsulation,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ControlValueAccessor, NgControl } from '@angular/forms';

export type AuthFieldIcon = 'user' | 'mail' | 'lock' | 'hash' | 'book';

/**
 * Ô nhập dùng chung: nhãn + biểu tượng + input + (nút hiện/ẩn nếu là mật khẩu) + dòng lỗi.
 * Dùng thẳng với reactive forms:
 *
 *   <app-auth-field label="Email" fieldId="email" type="email" icon="mail"
 *                   autocomplete="email" placeholder="tenban@example.com"
 *                   error="Nhập địa chỉ email hợp lệ." [index]="2" formControlName="email" />
 *
 * - Lỗi tự hiện khi control đã `touched` và `invalid`. Cần điều kiện riêng (vd. mật khẩu không khớp)
 *   thì truyền `[invalid]="..."` để thay cho trạng thái của control.
 * - Nội dung đặt bên trong thẻ (vd. thanh độ mạnh mật khẩu) hiện ngay dưới ô.
 */
@Component({
  selector: 'app-auth-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  // Tự nạp CSS dùng chung để dùng được cả ngoài <app-auth-page> (vd. trang đổi mật khẩu trong app).
  styleUrl: './auth-form.css',
  template: `
    <div class="af-field af-in" [style.--i]="index()">
      <label class="af-label" [attr.for]="fieldId()">{{ label() }}</label>
      <div class="af-control">
        @switch (icon()) {
          @case ('mail') {
            <svg viewBox="0 0 20 20" fill="none" class="af-icon" aria-hidden="true">
              <path d="M3.5 6.5A1.75 1.75 0 0 1 5.25 4.75h9.5A1.75 1.75 0 0 1 16.5 6.5v7a1.75 1.75 0 0 1-1.75 1.75h-9.5A1.75 1.75 0 0 1 3.5 13.5v-7Z" stroke="currentColor" stroke-width="1.5" />
              <path d="m4 6.5 6 4.25 6-4.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          }
          @case ('hash') {
            <svg viewBox="0 0 20 20" fill="none" class="af-icon" aria-hidden="true">
              <path d="M8.25 3.5 6.75 16.5M13.25 3.5l-1.5 13M4 7.75h12.5M3.5 12.25H16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          }
          @case ('book') {
            <svg viewBox="0 0 20 20" fill="none" class="af-icon" aria-hidden="true">
              <path d="M4 4.75A1.75 1.75 0 0 1 5.75 3H16v11.5H5.75A1.75 1.75 0 0 0 4 16.25V4.75Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              <path d="M4 16.25A1.75 1.75 0 0 0 5.75 18H16v-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          }
          @case ('lock') {
            <svg viewBox="0 0 20 20" fill="none" class="af-icon" aria-hidden="true">
              <path d="M5.5 8.5V6a4.5 4.5 0 0 1 9 0v2.5M4.75 8.5h10.5A1.75 1.75 0 0 1 17 10.25v5A1.75 1.75 0 0 1 15.25 17H4.75A1.75 1.75 0 0 1 3 15.25v-5A1.75 1.75 0 0 1 4.75 8.5Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          }
          @default {
            <svg viewBox="0 0 20 20" fill="none" class="af-icon" aria-hidden="true">
              <circle cx="10" cy="7" r="3.25" stroke="currentColor" stroke-width="1.5" />
              <path d="M3.75 16.25c.6-2.9 3.05-4.5 6.25-4.5s5.65 1.6 6.25 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          }
        }

        <input
          class="af-input"
          [class.af-input-pass]="isPassword()"
          [id]="fieldId()"
          [type]="inputType()"
          [value]="value()"
          [placeholder]="placeholder()"
          [attr.autocomplete]="autocomplete()"
          [disabled]="disabled()"
          [attr.aria-invalid]="hasError() ? true : null"
          [attr.aria-describedby]="hasError() ? fieldId() + '-error' : null"
          (input)="onInput($event)"
          (blur)="onBlur()"
        />

        @if (isPassword()) {
          <button
            type="button"
            class="af-eye"
            (click)="revealed.set(!revealed())"
            [attr.aria-label]="revealed() ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'"
            [attr.aria-pressed]="revealed()"
          >
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M2.5 10s2.7-5.25 7.5-5.25S17.5 10 17.5 10s-2.7 5.25-7.5 5.25S2.5 10 2.5 10Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              <circle cx="10" cy="10" r="2.25" stroke="currentColor" stroke-width="1.5" />
              @if (!revealed()) {
                <path d="M3.5 16.5 16.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              }
            </svg>
          </button>
        }
      </div>

      <div class="af-collapse" [class.is-open]="hasError()" [attr.aria-hidden]="hasError() ? null : true">
        <div class="af-collapse-inner">
          <p class="af-error" [id]="fieldId() + '-error'" [attr.role]="hasError() ? 'alert' : null">
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="7.25" stroke="currentColor" stroke-width="1.5" />
              <path d="M10 6.2v4.3M10 13.3h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            {{ shownError() }}
          </p>
        </div>
      </div>

      <ng-content />
    </div>
  `,
})
export class AuthField implements ControlValueAccessor, AfterContentInit {
  readonly label = input.required<string>();
  readonly fieldId = input.required<string>();
  readonly type = input<'text' | 'email' | 'password'>('text');
  readonly icon = input<AuthFieldIcon>('user');
  readonly placeholder = input('');
  readonly autocomplete = input('off');
  /** Nội dung dòng lỗi. */
  readonly error = input('');
  /** Ghi đè điều kiện hiện lỗi (mặc định: control touched && invalid). */
  readonly invalid = input<boolean | undefined>(undefined);
  /** Thứ tự xuất hiện trong chuỗi motion vào trang. */
  readonly index = input(0);

  private readonly ngControl = inject(NgControl, { self: true, optional: true });
  private readonly destroyRef = inject(DestroyRef);

  protected readonly value = signal('');
  protected readonly disabled = signal(false);
  protected readonly revealed = signal(false);
  private readonly tick = signal(0);

  /** Giữ chữ lỗi gần nhất để lúc dòng lỗi thu lại (hoặc đổi nội dung) chữ không biến mất ngay. */
  private lastError = '';
  protected readonly shownError = computed(() => {
    const current = this.error();
    if (current) {
      this.lastError = current;
    }
    return this.lastError;
  });

  protected readonly isPassword = computed(() => this.type() === 'password');
  protected readonly inputType = computed(() =>
    this.isPassword() && this.revealed() ? 'text' : this.type(),
  );

  private onChange: (value: string) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  constructor() {
    if (this.ngControl) {
      this.ngControl.valueAccessor = this;
    }
  }

  ngAfterContentInit(): void {
    // Control chỉ có sau khi FormControlName khởi tạo; theo dõi touched/status để cập nhật lỗi (OnPush).
    this.ngControl?.control?.events
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.tick.update((n) => n + 1));
  }

  protected hasError(): boolean {
    this.tick();
    const override = this.invalid();
    if (override !== undefined) {
      return override && !!this.error();
    }
    const control = this.ngControl?.control;
    return !!control && control.touched && control.invalid && !!this.error();
  }

  protected onInput(event: Event): void {
    const next = (event.target as HTMLInputElement).value;
    this.value.set(next);
    this.onChange(next);
  }

  protected onBlur(): void {
    this.onTouched();
  }

  writeValue(value: string | null): void {
    this.value.set(value ?? '');
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }
}