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
  ActivatedRoute,
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
} from '@angular/router';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../../core/services/auth.service';

/** Đường dẫn kèm query, để `routerLink` không mã hoá dấu `?` thành `%3F` trong path. */
export interface BreadcrumbTarget {
  path: string;
  queryParams?: Record<string, string>;
}

/** Link tĩnh, hoặc hàm nhận route hiện tại khi link phụ thuộc tham số URL (`?doc=...`). */
export type BreadcrumbLink =
  | string
  | BreadcrumbTarget
  | ((route: ActivatedRouteSnapshot) => string | BreadcrumbTarget | null);

/** Nhãn tĩnh, hoặc hàm khi nhãn phụ thuộc tham số URL (`?from=my-documents`). */
export type BreadcrumbLabel = string | ((route: ActivatedRouteSnapshot) => string);

/** Một mắt của đường dẫn; mắt cuối (trang hiện tại) không có `link`. */
export interface BreadcrumbCrumb {
  label: BreadcrumbLabel;
  link?: BreadcrumbLink;
}

/** Mắt sau khi `label`/`link` đã được chốt để template bind được `routerLink`. */
interface ResolvedCrumb {
  label: string;
  link?: BreadcrumbTarget;
}

/**
 * Đường dẫn trong topbar: `Trang chủ › Thư viện tài liệu › Chi tiết tài liệu`.
 *
 * Nhãn lấy từ `data.breadcrumb` của route (string hoặc mảng), nên thêm trang mới chỉ cần
 * khai báo data — không sửa component. Dùng chung cho cả khung sinh viên và admin;
 * "Trang chủ" trỏ về tổng quan đúng vai trò.
 */
@Component({
  selector: 'app-breadcrumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (trail().length > 0) {
      <nav class="min-w-0" aria-label="Đường dẫn">
        <ol class="flex min-w-0 items-center gap-1.5 text-[12.5px] leading-none">
          <li class="flex shrink-0 items-center">
            <a
              [routerLink]="homePath()"
              class="rounded px-1 py-0.5 text-muted transition hover:text-tide"
            >
              Trang chủ
            </a>
          </li>

          @for (item of trail(); track $index; let last = $last) {
            <li class="flex min-w-0 items-center gap-1.5">
              <svg viewBox="0 0 20 20" fill="none" class="h-3.5 w-3.5 shrink-0 text-mist" aria-hidden="true">
                <path
                  d="m8 5 5 5-5 5"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>

              @if (item.link && !last) {
                <a
                  [routerLink]="item.link.path"
                  [queryParams]="item.link.queryParams"
                  class="truncate rounded px-1 py-0.5 text-muted transition hover:text-tide"
                >
                  {{ item.label }}
                </a>
              } @else {
                <span class="truncate px-1 py-0.5 font-medium text-ink" aria-current="page">
                  {{ item.label }}
                </span>
              }
            </li>
          }
        </ol>
      </nav>
    }
  `,
})
export class Breadcrumb {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);

  protected readonly trail = signal<ResolvedCrumb[]>([]);
  protected readonly homePath = computed(() =>
    this.auth.isAdmin() ? '/admin/dashboard' : '/dashboard',
  );

  constructor() {
    this.refresh();
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.refresh());
  }

  /** Gom `data.breadcrumb` từ các route đang active, từ ngoài vào trong. */
  private refresh(): void {
    let route = this.route.snapshot;
    const trail: ResolvedCrumb[] = [];

    while (route.firstChild) {
      route = route.firstChild;

      const data = route.data['breadcrumb'] as BreadcrumbCrumb | BreadcrumbCrumb[] | undefined;
      if (!data) {
        continue;
      }

      const crumbs = Array.isArray(data) ? data : [data];
      trail.push(
        ...crumbs.map((crumb) => ({
          label: this.resolveLabel(crumb.label, route),
          link: this.resolveLink(crumb.link, route),
        })),
      );
    }

    this.trail.set(trail);
  }

  private resolveLabel(label: BreadcrumbLabel, route: ActivatedRouteSnapshot): string {
    return typeof label === 'function' ? label(route) : label;
  }

  private resolveLink(
    link: BreadcrumbLink | undefined,
    route: ActivatedRouteSnapshot,
  ): BreadcrumbTarget | undefined {
    const target = typeof link === 'function' ? (link(route) ?? undefined) : link;

    if (!target) {
      return undefined;
    }

    return typeof target === 'string' ? { path: target } : target;
  }
}
