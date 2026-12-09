import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { AdminService } from '../../../core/services/admin.service';
import { ToastService } from '../../../core/services/toast.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';

/**
 * Cấu hình hệ thống (admin).
 *
 * Hiện có một công tắc: cho phép hay tạm khoá việc đăng tài liệu. Backend đọc
 * `SystemSetting.document.uploadsEnabled` ngay trong `DocumentsService.create`, nên lưu
 * ở đây là áp dụng tức thì cho mọi sinh viên; tắt thì bài mới bị chặn với 403.
 */
@Component({
  selector: 'app-admin-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  templateUrl: './admin-settings.html',
  styleUrl: './admin-settings.css',
})
export class AdminSettings implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly adminApi = inject(AdminService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toasts = inject(ToastService);

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly currentEnabled = signal<boolean | null>(null);

  protected readonly form = this.fb.nonNullable.group({ uploadsEnabled: [true] });
  /** Giá trị đang chọn trong form, để dòng mô tả cạnh công tắc đổi ngay khi bật/tắt. */
  protected readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  /** Chỉ bật "Lưu cấu hình" khi công tắc khác giá trị đang áp dụng trên server. */
  protected readonly hasChanges = computed(() => {
    const enabled = this.currentEnabled();
    return enabled !== null && this.formValue().uploadsEnabled !== enabled;
  });

  ngOnInit(): void {
    this.adminApi
      .settings()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (settings) => {
          this.currentEnabled.set(settings.uploadsEnabled);
          this.form.setValue({ uploadsEnabled: settings.uploadsEnabled });
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.toasts.errorFrom(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }

  protected currentLabel(): string {
    const enabled = this.currentEnabled();

    if (enabled === null) {
      return '—';
    }

    return enabled ? 'Đang cho phép đăng bài' : 'Đang tạm khoá đăng bài';
  }

  protected save(): void {
    if (!this.hasChanges()) {
      return;
    }

    this.saving.set(true);

    const { uploadsEnabled } = this.form.getRawValue();

    this.adminApi
      .updateSettings({ uploadsEnabled })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (settings) => {
          this.saving.set(false);
          this.currentEnabled.set(settings.uploadsEnabled);
          this.toasts.success(
            settings.uploadsEnabled
              ? 'Đã bật đăng tài liệu'
              : 'Đã tắt đăng tài liệu',
          );
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.toasts.errorFrom(getApiErrorMessages(error));
        },
      });
  }
}
