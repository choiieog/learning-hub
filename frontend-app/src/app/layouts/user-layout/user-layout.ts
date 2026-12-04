import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AppNotification } from '../../core/models';
import { AiChat } from '../../features/ai-chat/ai-chat';
import { Breadcrumb } from '../../shared/components/breadcrumb/breadcrumb';
import { AccountMenu } from '../account-menu/account-menu';
import { AuthService } from '../../core/services/auth.service';
import { NotificationStateService } from '../../core/services/notification-state.service';
import { NotificationService } from '../../core/services/notification.service';

/**
 * Khung giao diện cho sinh viên: rail cố định + header (chuông thông báo, tài khoản).
 */
@Component({
  selector: 'app-user-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, DatePipe, AccountMenu, Breadcrumb, AiChat],
  templateUrl: './user-layout.html',
  styleUrl: './user-layout.css',
})
export class UserLayout {
  protected readonly auth = inject(AuthService);
  private readonly notificationsApi = inject(NotificationService);
  private readonly notificationState = inject(NotificationStateService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly panelRoot = viewChild<ElementRef<HTMLElement>>('panelRoot');

  protected readonly panelOpen = signal(false);
  protected readonly notifications = signal<AppNotification[]>([]);
  /** Dùng chung với trang /notifications để badge đổi ngay khi đọc tin ở đó. */
  protected readonly unreadCount = this.notificationState.unreadCount;
  protected readonly loading = signal(false);

  constructor() {
    this.load();
  }

  protected togglePanel(): void {
    const next = !this.panelOpen();
    this.panelOpen.set(next);

    if (next) {
      this.load();
    }
  }

  /**
   * Bấm ra ngoài thì đóng popover.
   *
   * Không dùng lớp phủ `fixed inset-0`: `.topbar` có animation còn giữ `transform`, nên
   * lớp phủ fixed bị neo vào topbar (chỉ cao 72px) thay vì cả viewport và bấm ra ngoài
   * không trúng nó.
   */
  @HostListener('document:pointerdown', ['$event'])
  protected onDocumentPointerDown(event: PointerEvent): void {
    if (!this.panelOpen()) {
      return;
    }

    const root = this.panelRoot()?.nativeElement;

    if (root && event.target instanceof Node && root.contains(event.target)) {
      return;
    }

    this.panelOpen.set(false);
  }

  /**
   * Mở thông báo: đánh dấu đã đọc rồi mở trang tất cả thông báo.
   * Không nhảy thẳng vào chi tiết tài liệu để người dùng còn thấy các tin khác.
   */
  protected openNotification(item: AppNotification): void {
    if (!item.readAt) {
      this.notificationState
        .markRead(item.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.notifications.update((list) =>
              list.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)),
            );
          },
          error: () => undefined,
        });
    }

    this.panelOpen.set(false);
    void this.router.navigate(['/notifications']);
  }

  protected markAllRead(): void {
    this.notificationState
      .markAllRead()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          const now = new Date().toISOString();
          this.notifications.update((list) => list.map((n) => ({ ...n, readAt: n.readAt ?? now })));
        },
        error: () => undefined,
      });
  }

  private load(): void {
    this.loading.set(true);

    this.notificationsApi
      .list({ limit: 8 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.notifications.set(page.items);
          this.notificationState.sync(page);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }
}
