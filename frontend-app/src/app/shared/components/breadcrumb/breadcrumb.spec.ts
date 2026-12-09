import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, provideRouter, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes as appRoutes } from '../../../app.routes';
import { AuthService } from '../../../core/services/auth.service';
import { Breadcrumb, BreadcrumbCrumb } from './breadcrumb';

@Component({ selector: 'app-empty-page', template: '' })
class EmptyPage {}

@Component({
  selector: 'app-breadcrumb-host',
  imports: [Breadcrumb],
  template: '<app-breadcrumb />',
})
class Host {}

const routes: Routes = [
  {
    path: '',
    component: Host,
    children: [
      {
        // Route cha không khai báo breadcrumb: mắt cha do route con tự liệt kê,
        // đúng như cấu hình thật trong app.routes.ts.
        path: 'documents',
        children: [
          {
            path: ':id',
            component: EmptyPage,
            data: {
              breadcrumb: [
                { label: 'Thư viện tài liệu', link: '/documents' },
                { label: 'Chi tiết tài liệu' },
              ],
            },
          },
        ],
      },
      {
        path: 'viewer',
        component: EmptyPage,
        data: {
          // Link của mắt giữa phụ thuộc `?doc=` nên khai báo dạng hàm (như route /viewer thật).
          breadcrumb: [
            { label: 'Thư viện tài liệu', link: '/documents' },
            {
              label: 'Chi tiết tài liệu',
              link: (route: ActivatedRouteSnapshot) => {
                const docId = route.queryParamMap.get('doc');
                return docId ? `/documents/${docId}` : null;
              },
            },
            { label: 'Xem tệp' },
          ],
        },
      },
      { path: 'admin/users', component: EmptyPage, data: { breadcrumb: { label: 'Quản lý tài khoản' } } },
    ],
  },
];

describe('Breadcrumb', () => {
  let isAdmin = false;

  beforeEach(() => {
    isAdmin = false;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthService, useValue: { isAdmin: () => isAdmin } },
      ],
    });
  });

  it('hiện đường dẫn bắt đầu từ Trang chủ và nối theo route data', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/documents/doc-1');

    const nav = harness.routeNativeElement?.querySelector('nav') as HTMLElement;
    expect(nav.getAttribute('aria-label')).toBe('Đường dẫn');
    expect(nav.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Trang chủ Thư viện tài liệu Chi tiết tài liệu',
    );
    // Mắt cuối là trang hiện tại, không phải link.
    expect(nav.querySelector('[aria-current="page"]')?.textContent?.trim()).toBe('Chi tiết tài liệu');
  });

  it('link dạng hàm resolve theo query param của route hiện tại', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/viewer?doc=doc-7');

    const links = Array.from(
      harness.routeNativeElement?.querySelectorAll('a') ?? [],
    ) as HTMLAnchorElement[];

    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([
      ['Trang chủ', '/dashboard'],
      ['Thư viện tài liệu', '/documents'],
      ['Chi tiết tài liệu', '/documents/doc-7'],
    ]);
    expect(harness.routeNativeElement?.querySelector('[aria-current="page"]')?.textContent?.trim()).toBe(
      'Xem tệp',
    );
  });

  it('thiếu ?doc= thì mắt Chi tiết tài liệu chỉ là chữ, không phải link', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/viewer');

    const links = Array.from(harness.routeNativeElement?.querySelectorAll('a') ?? []);
    expect(links).toHaveLength(2);
    expect(harness.routeNativeElement?.querySelector('nav')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Trang chủ Thư viện tài liệu Chi tiết tài liệu Xem tệp',
    );
  });

  it('Trang chủ trỏ về tổng quan admin với tài khoản quản trị', async () => {
    isAdmin = true;
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/users');

    const home = harness.routeNativeElement?.querySelector('a') as HTMLAnchorElement;
    expect(home.textContent?.trim()).toBe('Trang chủ');
    expect(home.getAttribute('href')).toBe('/admin/dashboard');
  });
});

/** Mọi đường dẫn route (kể cả route con) để đối chiếu link breadcrumb. */
function routePaths(list: Routes, parent = ''): string[] {
  return list.flatMap((route) => {
    const path = [parent, route.path ?? ''].filter(Boolean).join('/');
    return [`/${path}`, ...(route.children ? routePaths(route.children, path) : [])];
  });
}

describe('breadcrumb của app.routes', () => {
  it('mọi link trong data.breadcrumb đều trỏ tới route có thật', () => {
    const paths = new Set(routePaths(appRoutes));
    const links: string[] = [];

    const walk = (list: Routes): void => {
      for (const route of list) {
        const data = route.data?.['breadcrumb'] as BreadcrumbCrumb | BreadcrumbCrumb[] | undefined;
        const crumbs = data ? (Array.isArray(data) ? data : [data]) : [];

        for (const crumb of crumbs) {
          if (typeof crumb.link === 'string') {
            links.push(crumb.link);
          }
        }

        if (route.children) {
          walk(route.children);
        }
      }
    };

    walk(appRoutes);

    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((link) => !paths.has(link))).toEqual([]);
  });
});
