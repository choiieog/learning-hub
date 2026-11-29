import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { AdminUserDetail, AdminUserSummary, PaginationMeta } from '../../../core/models';
import { AdminService } from '../../../core/services/admin.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { initials } from '../../../core/utils/format.util';

const PAGE_SIZE = 6;

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Hoạt động',
  WARNED: 'Đã cảnh báo',
  BANNED: 'Bị khoá',
};

/**
 * Quản lý tài khoản (admin).
 *
 * Tìm theo email/họ tên/mã SV, lọc role + trạng thái + "chỉ tài khoản bị cảnh báo".
 * Chọn một dòng để xem chi tiết và 10 cảnh báo gần nhất; gửi cảnh báo kèm lý do
 * (backend tự khoá tài khoản ở cảnh báo thứ 3 và trả chi tiết mới).
 */
@Component({
  selector: 'app-admin-users',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, DatePipe],
  templateUrl: './admin-users.html',
  styleUrl: './admin-users.css',
})
export class AdminUsers implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly adminService = inject(AdminService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly loading = signal(true);
  protected readonly loadingDetail = signal(false);
  protected readonly errors = signal<string[]>([]);
  protected readonly success = signal<string | null>(null);
  protected readonly items = signal<AdminUserSummary[]>([]);
  protected readonly meta = signal<PaginationMeta>({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 0 });
  protected readonly selected = signal<AdminUserDetail | null>(null);
  /** Một phần tử để `@for` tạo lại khối chi tiết khi đổi tài khoản, nhờ đó motion chạy lại. */
  protected readonly selectedUsers = computed(() => {
    const user = this.selected();
    return user ? [user] : [];
  });
  protected readonly warning = signal(false);
  protected readonly warnError = signal<string | null>(null);

  protected readonly rangeLabel = computed(() => {
    const meta = this.meta();

    if (meta.total === 0) {
      return '0 tài khoản';
    }

    const from = (meta.page - 1) * meta.limit + 1;
    const to = Math.min(meta.page * meta.limit, meta.total);

    return `${from}–${to} trong ${meta.total} tài khoản`;
  });

  /** Tối đa 5 số trang quanh trang hiện tại, giống các trang khác. */
  protected readonly pages = computed(() => {
    const { page, totalPages } = this.meta();
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);

    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  });

  protected readonly filters = this.fb.nonNullable.group({
    keyword: [''],
    role: [''],
    status: [''],
    warnedOnly: [false],
  });

  protected readonly warnForm = this.fb.nonNullable.group({
    reason: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(500)]],
  });

  protected readonly roleOptions = [
    { value: '', label: 'Tất cả' },
    { value: 'USER', label: 'Sinh viên' },
    { value: 'ADMIN', label: 'Quản trị' },
  ];

  protected readonly statusOptions = [
    { value: '', label: 'Tất cả' },
    { value: 'ACTIVE', label: 'Hoạt động' },
    { value: 'WARNED', label: 'Đã cảnh báo' },
    { value: 'BANNED', label: 'Bị khoá' },
  ];

  /**
   * URL là nguồn sự thật của bộ lọc: F5, Back hay gửi link cho đồng nghiệp đều
   * giữ đúng keyword/role/status/warnedOnly/page.
   */
  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.filters.setValue({
        keyword: params.get('keyword') ?? '',
        role: params.get('role') ?? '',
        status: params.get('status') ?? '',
        warnedOnly: params.get('warnedOnly') === 'true',
      });

      this.fetch(Number(params.get('page')) || 1);
    });

    // Gõ tới đâu lọc tới đó: chờ người dùng dừng gõ 300ms rồi ghi URL (fetch do subscription trên).
    this.filters.controls.keyword.valueChanges
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((keyword) => {
        // URL đổi (F5/Back) cũng làm valueChanges phát lại: bỏ qua khi từ khoá không thật sự đổi,
        // nếu không sẽ kéo người dùng về trang 1 ngoài ý muốn.
        if (keyword.trim() === (this.route.snapshot.queryParamMap.get('keyword') ?? '')) {
          return;
        }

        this.success.set(null);
        this.writeUrl(1);
      });
  }

  protected userInitials(fullName: string): string {
    return initials(fullName);
  }

  protected statusLabel(status: string): string {
    return STATUS_LABEL[status] ?? status;
  }

  protected statusBadgeClass(status: string): string {
    const base = 'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold';

    if (status === 'BANNED') {
      return `${base} bg-danger-soft text-danger`;
    }

    if (status === 'WARNED') {
      return `${base} bg-warning-soft text-warning`;
    }

    return `${base} bg-success-soft text-success`;
  }

  protected applyFilters(): void {
    this.success.set(null);
    this.writeUrl(1);
  }

  protected setRole(role: string): void {
    this.filters.controls.role.setValue(role);
    this.applyFilters();
  }

  protected setStatus(status: string): void {
    this.filters.controls.status.setValue(status);
    this.applyFilters();
  }

  protected toggleWarnedOnly(): void {
    this.filters.controls.warnedOnly.setValue(!this.filters.controls.warnedOnly.value);
    this.applyFilters();
  }

  protected hasActiveFilters(): boolean {
    const { keyword, role, status, warnedOnly } = this.filters.getRawValue();
    return Boolean(keyword.trim() || role || status || warnedOnly);
  }

  protected clearFilters(): void {
    this.filters.reset({ keyword: '', role: '', status: '', warnedOnly: false });
    this.applyFilters();
  }

  protected goToPage(page: number): void {
    if (page < 1 || (this.meta().totalPages > 0 && page > this.meta().totalPages)) {
      return;
    }

    this.writeUrl(page);
  }

  /** Ghi bộ lọc hiện tại lên URL; subscription queryParamMap sẽ gọi fetch. */
  private writeUrl(page: number): void {
    const { keyword, role, status, warnedOnly } = this.filters.getRawValue();
    const queryParams: Record<string, string | number> = {};

    if (keyword.trim()) {
      queryParams['keyword'] = keyword.trim();
    }
    if (role) {
      queryParams['role'] = role;
    }
    if (status) {
      queryParams['status'] = status;
    }
    if (warnedOnly) {
      queryParams['warnedOnly'] = 'true';
    }
    if (page > 1) {
      queryParams['page'] = page;
    }

    const url = this.router.createUrlTree([], { relativeTo: this.route, queryParams });

    // Gõ tiếp mà bộ lọc không đổi (ví dụ thêm khoảng trắng) thì không điều hướng lại.
    if (this.router.serializeUrl(url) === this.router.url) {
      return;
    }

    void this.router.navigateByUrl(url, { replaceUrl: true });
  }

  protected selectUser(id: string): void {
    this.loadingDetail.set(true);
    this.warnError.set(null);
    this.warnForm.reset({ reason: '' });

    this.adminService
      .user(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => {
          this.selected.set(user);
          this.loadingDetail.set(false);
        },
        error: (error: unknown) => {
          this.errors.set(getApiErrorMessages(error));
          this.loadingDetail.set(false);
        },
      });
  }

  protected warn(user: AdminUserDetail): void {
    if (this.warnForm.invalid) {
      this.warnForm.markAllAsTouched();
      this.warnError.set('Lý do cảnh báo phải có ít nhất 10 ký tự.');
      return;
    }

    this.warning.set(true);
    this.warnError.set(null);
    this.errors.set([]);
    this.success.set(null);

    this.adminService
      .warnUser(user.id, this.warnForm.controls.reason.value)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.warning.set(false);
          this.selected.set(updated);
          this.warnForm.reset({ reason: '' });
          this.success.set(
            updated.status === 'BANNED'
              ? `Đã gửi cảnh báo thứ ${updated.warningCount}. Tài khoản đã bị khoá.`
              : `Đã gửi cảnh báo thứ ${updated.warningCount} cho ${updated.fullName}.`,
          );
          this.fetch(this.meta().page, false);
        },
        error: (error: unknown) => {
          this.warning.set(false);
          this.warnError.set(getApiErrorMessages(error).join(' '));
        },
      });
  }

  private fetch(page: number, showLoading = true): void {
    if (showLoading) {
      this.loading.set(true);
    }
    this.errors.set([]);

    const { keyword, role, status, warnedOnly } = this.filters.getRawValue();

    this.adminService
      .users({
        keyword: keyword.trim() || undefined,
        role: role ? (role as 'USER' | 'ADMIN') : undefined,
        status: status ? (status as 'ACTIVE' | 'WARNED' | 'BANNED') : undefined,
        warnedOnly: warnedOnly || undefined,
        page,
        limit: PAGE_SIZE,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.items.set(result.items);
          this.meta.set(result.meta);
          this.loading.set(false);

          const current = this.selected();
          const stillVisible = current && result.items.some((item) => item.id === current.id);
          if (!stillVisible) {
            const first = result.items[0];
            if (first) {
              this.selectUser(first.id);
            } else {
              this.selected.set(null);
            }
          }
        },
        error: (error: unknown) => {
          this.errors.set(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }
}
