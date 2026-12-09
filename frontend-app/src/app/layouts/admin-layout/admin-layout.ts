import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { AiChat } from '../../features/ai-chat/ai-chat';
import { Breadcrumb } from '../../shared/components/breadcrumb/breadcrumb';
import { AccountMenu } from '../account-menu/account-menu';

/**
 * Khung dashboard admin: rail chức năng cố định + topbar chỉ có menu tài khoản.
 * Không có lối quay lại giao diện sinh viên.
 */
@Component({
  selector: 'app-admin-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AccountMenu, Breadcrumb, AiChat],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.css',
})
export class AdminLayout {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /** URL hiện tại, cập nhật sau mỗi lần điều hướng để rail sáng đúng mục. */
  private readonly currentUrl = signal(this.router.url);

  /**
   * Trang xem tệp của admin nằm ở `/admin/viewer`, không khớp tiền tố `/admin/documents`,
   * nên rail phải tự tính để "Duyệt tài liệu" vẫn sáng khi đang đọc tệp.
   */
  protected readonly approvalActive = computed(() => {
    const url = this.currentUrl();
    return url.startsWith('/admin/documents') || url.startsWith('/admin/viewer');
  });

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.currentUrl.set(this.router.url));
  }
}
