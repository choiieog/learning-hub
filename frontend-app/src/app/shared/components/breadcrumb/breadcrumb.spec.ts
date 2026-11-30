import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../../core/services/auth.service';
import { Breadcrumb } from './breadcrumb';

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

  it('Trang chủ trỏ về tổng quan admin với tài khoản quản trị', async () => {
    isAdmin = true;
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/users');

    const home = harness.routeNativeElement?.querySelector('a') as HTMLAnchorElement;
    expect(home.textContent?.trim()).toBe('Trang chủ');
    expect(home.getAttribute('href')).toBe('/admin/dashboard');
  });
});
