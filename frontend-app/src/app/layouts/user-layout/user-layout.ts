import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter } from 'rxjs/operators';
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
  /** Ngăn kéo điều hướng trên tablet và điện thoại (dưới 1024px). */
  protected readonly railOpen = signal(false);
  protected readonly notifications = signal<AppNotification[]>([]);
  /** Dùng chung với trang /notifications để badge đổi ngay khi đọc tin ở đó. */
  protected readonly unreadCount = this.notificationState.unreadCount;
  protected readonly loading = signal(false);

  /** URL hiện tại, cập nhật sau mỗi lần điều hướng để rail sáng đúng mục. */
  private readonly currentUrl = signal(this.router.url);

  /**
   * Bài đang mở từ "Đã chia sẻ" (`?from=my-documents`): rail phải sáng "Đã chia sẻ",
   * dù đường dẫn vẫn nằm dưới `/documents`.
   */
  private readonly openedFromMyDocuments = computed(() => {
    const [, query = ''] = this.currentUrl().split('?');
    return new URLSearchParams(query).get('from') === 'my-documents';
  });

  protected readonly libraryActive = computed(() => {
    const url = this.currentUrl();

    // `/viewer` không nằm dưới `/documents` nhưng vẫn thuộc luồng đọc tài liệu thư viện.
    return (url.startsWith('/documents') || url.startsWith('/viewer')) && !this.openedFromMyDocuments();
  });

  protected readonly myDocumentsActive = computed(
    () => this.currentUrl().startsWith('/my-documents') || this.openedFromMyDocuments(),
  );

  constructor() {
    this.load();

    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.currentUrl.set(this.router.url);
        this.railOpen.set(false);
      });
  }

  protected toggleRail(): void {
    this.railOpen.update((open) => !open);
  }

  protected closeRail(): void {
    this.railOpen.set(false);
  }

  /** Đóng ngăn kéo khi bấm Esc. */
  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    this.railOpen.set(false);
  }

  /** Mở rộng về màn hình desktop thì đóng ngăn kéo để lần thu nhỏ sau không tự mở lại. */
  @HostListener('window:resize')
  protected onWindowResize(): void {
    if (this.railOpen() && window.innerWidth >= 1024) {
      this.railOpen.set(false);
    }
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
