import { Component, HostListener, effect, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { AuthField, AuthSubmit } from '../../components/auth-form';
import {
  AddSubjectDialogService,
  CODE_DUPLICATE_MESSAGE,
  CODE_RE,
  CODE_RULE_MESSAGE,
  NAME_RULE_MESSAGE,
} from './add-subject-dialog.service';

/**
 * Hộp thoại thêm môn học. Ô nhập, dòng lỗi (có chuyển động mở/đóng) và nút dùng chung bộ
 * `auth-form` để giống các form khác; kiểm tra hợp lệ nằm ở form bên dưới.
 */
@Component({
  selector: 'app-add-subject-dialog',
  standalone: true,
  imports: [ReactiveFormsModule, AuthField, AuthSubmit],
  template: `
    @if (svc.state(); as s) {
      <div class="backdrop" (click)="svc.cancel()">
        <div class="ring" (click)="$event.stopPropagation()">
          <div class="card" role="dialog" aria-modal="true" aria-labelledby="as-title">
            <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
              <header class="head">
                <div class="head-text">
                  <h2 id="as-title">{{ s.title }}</h2>
                  <p class="subtitle">{{ s.subtitle }}</p>
                </div>

                <button type="button" class="close" aria-label="Đóng" (click)="svc.cancel()">
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                  </svg>
                </button>
              </header>

              <div class="body">
                <app-auth-field
                  label="Mã môn"
                  fieldId="as-code"
                  icon="hash"
                  autocomplete="off"
                  [placeholder]="s.codePlaceholder"
                  [error]="codeError()"
                  [index]="0"
                  formControlName="code"
                />

                <app-auth-field
                  label="Tên môn"
                  fieldId="as-name"
                  icon="book"
                  autocomplete="off"
                  [placeholder]="s.namePlaceholder"
                  [error]="nameError()"
                  [index]="1"
                  formControlName="name"
                />
              </div>

              <div class="actions">
                <app-auth-submit
                  class="confirm-btn confirm-btn--cancel"
                  type="button"
                  variant="outline"
                  [label]="s.cancelText"
                  (click)="svc.cancel()"
                />
                <app-auth-submit 
                class="confirm-btn confirm-btn--add"
                [label]="s.confirmText" 
                />
              </div>
            </form>
          </div>
        </div>
      </div>
    }
  `,
  styleUrl: './add-subject-dialog.component.css',
})
export class AddSubjectDialogComponent {
  protected readonly svc = inject(AddSubjectDialogService);
  private readonly fb = inject(FormBuilder);

 protected readonly form = this.fb.nonNullable.group({
    code: [
      '',
      [
        (control: AbstractControl): ValidationErrors | null =>
          CODE_RE.test(String(control.value).trim().toUpperCase()) ? null : { pattern: true },
        (control: AbstractControl): ValidationErrors | null =>
          this.svc.state()?.existingCodes.includes(String(control.value).trim().toUpperCase())
            ? { duplicate: true }
            : null,
      ],
    ],
    name: [
      '',
      [(control: AbstractControl) => (String(control.value).trim().length < 3 ? { minlength: true } : null)],
    ],
  });

  constructor() {
    // Mỗi lần mở: làm sạch form và đưa con trỏ vào ô mã môn.
    effect(() => {
      if (this.svc.state()) {
        this.form.reset();
        setTimeout(() => document.getElementById('as-code')?.focus(), 60);
      }
    });

    // Mã môn tự viết hoa khi gõ.
    this.form.controls.code.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
      const upper = value.toUpperCase();
      if (upper !== value) {
        this.form.controls.code.setValue(upper);
      }
    });
  }

  protected codeError(): string {
    const errors = this.form.controls.code.errors;
    if (!errors) return '';
    return errors['duplicate'] ? CODE_DUPLICATE_MESSAGE : CODE_RULE_MESSAGE;
  }

  protected nameError(): string {
    return this.form.controls.name.errors ? NAME_RULE_MESSAGE : '';
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { code, name } = this.form.getRawValue();
    this.svc.confirm({ code: code.trim().toUpperCase(), name: name.trim() });
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.svc.state()) this.svc.cancel();
  }
}