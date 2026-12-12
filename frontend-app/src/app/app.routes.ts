import { ActivatedRouteSnapshot, Routes } from '@angular/router';
import { adminGuard } from './core/guards/admin.guard';
import { authGuard } from './core/guards/auth.guard';
import { guestGuard } from './core/guards/guest.guard';
import { studentGuard } from './core/guards/student.guard';
import { unsavedChangesGuard } from './core/guards/unsaved-changes.guard';
import type { BreadcrumbTarget } from './shared/components/breadcrumb/breadcrumb';

/**
 * Chi tiết tài liệu mở từ trang "Đã chia sẻ" (bài của chính mình) mang `?from=my-documents`,
 * để mắt cha của breadcrumb là "Đã chia sẻ" thay vì "Thư viện tài liệu".
 */
const openedFromMyDocuments = (route: ActivatedRouteSnapshot): boolean =>
  route.queryParamMap.get('from') === 'my-documents';

/** Mắt cha dùng chung cho chi tiết tài liệu và trang xem tệp. */
const documentsParentCrumb = {
  label: (route: ActivatedRouteSnapshot): string =>
    openedFromMyDocuments(route) ? 'Đã chia sẻ' : 'Thư viện tài liệu',
  link: (route: ActivatedRouteSnapshot): string =>
    openedFromMyDocuments(route) ? '/my-documents' : '/documents',
};

/**
 * Sơ đồ route:
 *   /                                → Landing      (công khai, khách xem được)
 *   /auth/login, /auth/register      → AuthLayout  (guestGuard)
 *   /auth/verify-email?token=...     → AuthLayout  (guestGuard, link trong email)
 *   /auth/forgot-password            → AuthLayout  (guestGuard, yêu cầu link đặt lại mật khẩu)
 *   /auth/reset-password?token=...   → AuthLayout  (guestGuard, link đặt lại mật khẩu trong email)
 *   /dashboard, /documents, ...      → UserLayout  (authGuard + studentGuard)
 *   /notifications                   → UserLayout  (authGuard + studentGuard, trang danh sách đầy đủ)
 *   /admin/...                       → AdminLayout (authGuard + adminGuard)
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Learning Hub — Chia sẻ tài liệu học tập',
    loadComponent: () =>
      import('./features/marketing/landing/landing').then((m) => m.Landing),
  },

  {
    path: 'auth',
    loadComponent: () => import('./layouts/auth-layout/auth-layout').then((m) => m.AuthLayout),
    children: [
      {
        path: 'login',
        title: 'Đăng nhập · Learning Hub',
        canActivate: [guestGuard],
        loadComponent: () => import('./features/auth/login/login').then((m) => m.Login),
      },
      {
        path: 'register',
        title: 'Đăng ký · Learning Hub',
        canActivate: [guestGuard],
        loadComponent: () => import('./features/auth/register/register').then((m) => m.Register),
      },
      {
        path: 'verify-email',
        title: 'Xác thực email · Learning Hub',
        canActivate: [guestGuard],
        loadComponent: () =>
          import('./features/auth/verify-email/verify-email').then(
            (m) => m.VerifyEmail,
          ),
      },
      {
        path: 'forgot-password',
        title: 'Quên mật khẩu · Learning Hub',
        canActivate: [guestGuard],
        loadComponent: () =>
          import('./features/auth/forgot-password/forgot-password').then(
            (m) => m.ForgotPassword,
          ),
      },
      {
        path: 'reset-password',
        title: 'Đặt lại mật khẩu · Learning Hub',
        canActivate: [guestGuard],
        loadComponent: () =>
          import('./features/auth/reset-password/reset-password').then(
            (m) => m.ResetPassword,
          ),
      },
      { path: '', pathMatch: 'full', redirectTo: 'login' },
    ],
  },

  {
    path: '',
    loadComponent: () => import('./layouts/user-layout/user-layout').then((m) => m.UserLayout),
    canActivate: [authGuard, studentGuard],
    children: [
      {
        path: 'dashboard',
        title: 'Tổng quan · Learning Hub',
        data: { breadcrumb: { label: 'Tổng quan' } },
        loadComponent: () =>
          import('./features/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'documents',
        title: 'Tài liệu · Learning Hub',
        data: { breadcrumb: { label: 'Thư viện tài liệu' } },
        loadComponent: () =>
          import('./features/documents/document-list/document-list').then(
            (m) => m.DocumentList,
          ),
      },
      {
        path: 'documents/:id',
        title: 'Chi tiết tài liệu · Learning Hub',
        data: {
          breadcrumb: [documentsParentCrumb, { label: 'Chi tiết tài liệu' }],
        },
        loadComponent: () =>
          import('./features/documents/document-detail/document-detail').then(
            (m) => m.DocumentDetailPage,
          ),
      },
      {
        path: 'viewer',
        title: 'Xem tệp · Learning Hub',
        data: {
          breadcrumb: [
            documentsParentCrumb,
            {
              label: 'Chi tiết tài liệu',
              link: (route: ActivatedRouteSnapshot) => {
                const docId = route.queryParamMap.get('doc');
                if (!docId) {
                  return null;
                }

                return openedFromMyDocuments(route)
                  ? { path: `/documents/${docId}`, queryParams: { from: 'my-documents' } }
                  : `/documents/${docId}`;
              },
            },
            { label: 'Xem tệp' },
          ],
        },
        loadComponent: () =>
          import('./features/documents/document-viewer/document-viewer').then(
            (m) => m.DocumentViewerPage,
          ),
      },
      {
        path: 'upload',
        title: 'Đăng tài liệu · Learning Hub',
        data: { breadcrumb: { label: 'Đăng tài liệu' } },
        loadComponent: () =>
          import('./features/documents/document-upload/document-upload').then(
            (m) => m.DocumentUpload,
          ),
      },
      {
        path: 'my-documents',
        title: 'Tài liệu đã chia sẻ · Learning Hub',
        data: { breadcrumb: { label: 'Đã chia sẻ' } },
        loadComponent: () =>
          import('./features/documents/my-documents/my-documents').then(
            (m) => m.MyDocuments,
          ),
      },
      {
        path: 'leaderboard',
        title: 'Bảng xếp hạng · Learning Hub',
        data: { breadcrumb: { label: 'Bảng xếp hạng' } },
        loadComponent: () =>
          import('./features/leaderboard/leaderboard').then(
            (m) => m.Leaderboard,
          ),
      },
      {
        path: 'notifications',
        title: 'Thông báo · Learning Hub',
        data: { breadcrumb: { label: 'Thông báo' } },
        loadComponent: () =>
          import('./features/notifications/notification-list/notification-list').then(
            (m) => m.NotificationList,
          ),
      },
      {
        path: 'profile',
        title: 'Hồ sơ · Learning Hub',
        data: { breadcrumb: { label: 'Hồ sơ cá nhân' } },
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () =>
          import('./features/profile/profile').then((m) => m.Profile),
      },
      {
        path: 'profile/password',
        title: 'Đổi mật khẩu · Learning Hub',
        data: { breadcrumb: { label: 'Đổi mật khẩu' } },
        loadComponent: () =>
          import('./features/change-password/change-password').then(
            (m) => m.ChangePassword,
          ),
      },
    ],
  },

  {
    path: 'admin',
    loadComponent: () => import('./layouts/admin-layout/admin-layout').then((m) => m.AdminLayout),
    canActivate: [authGuard, adminGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        title: 'Quản trị · Learning Hub',
        data: { breadcrumb: { label: 'Tổng quan' } },
        loadComponent: () =>
          import('./features/admin/admin-dashboard/admin-dashboard').then(
            (m) => m.AdminDashboard,
          ),
      },
      {
        path: 'subjects',
        title: 'Danh mục môn học · Learning Hub',
        data: { breadcrumb: { label: 'Môn học' } },
        loadComponent: () =>
          import('./features/admin/admin-subjects/admin-subjects').then(
            (m) => m.AdminSubjects,
          ),
      },
      {
        path: 'documents',
        title: 'Phê duyệt bài viết · Learning Hub',
        data: { breadcrumb: { label: 'Duyệt tài liệu' } },
        loadComponent: () =>
          import('./features/admin/admin-document-approval/admin-document-approval').then(
            (m) => m.AdminDocumentApproval,
          ),
      },
      {
        path: 'reports',
        title: 'Tài liệu bị báo lỗi · Learning Hub',
        data: { breadcrumb: { label: 'Tài liệu bị báo lỗi' } },
        loadComponent: () =>
          import('./features/admin/admin-document-reports/admin-document-reports').then(
            (m) => m.AdminDocumentReports,
          ),
      },
      {
        path: 'viewer',
        title: 'Xem tệp · Quản trị Learning Hub',
        data: {
          breadcrumb: [
            {
              label: 'Duyệt tài liệu',
              // Mắt này phải mở lại đúng tài liệu đang xem, giống nút "Quay lại"; nếu chỉ trỏ
              // về /admin/documents thì trang duyệt mất tài liệu vừa bấm.
              link: (route: ActivatedRouteSnapshot): string | BreadcrumbTarget => {
                const docId = route.queryParamMap.get('doc');

                if (!docId) {
                  return '/admin/documents';
                }

                return {
                  path: '/admin/documents',
                  queryParams: {
                    status: route.queryParamMap.get('status') ?? 'PENDING',
                    documentId: docId,
                  },
                };
              },
            },
            { label: 'Xem tệp' },
          ],
        },
        loadComponent: () =>
          import('./features/documents/document-viewer/document-viewer').then(
            (m) => m.DocumentViewerPage,
          ),
      },
      {
        path: 'users',
        title: 'Quản lý tài khoản · Learning Hub',
        data: { breadcrumb: { label: 'Quản lý tài khoản' } },
        loadComponent: () =>
          import('./features/admin/admin-users/admin-users').then((m) => m.AdminUsers),
      },
      {
        path: 'broadcast',
        title: 'Thông báo hàng loạt · Learning Hub',
        data: { breadcrumb: { label: 'Gửi thông báo' } },
        loadComponent: () =>
          import('./features/admin/admin-broadcast/admin-broadcast').then(
            (m) => m.AdminBroadcast,
          ),
      },
      {
        path: 'settings',
        title: 'Cấu hình hệ thống · Learning Hub',
        data: { breadcrumb: { label: 'Cấu hình hệ thống' } },
        loadComponent: () =>
          import('./features/admin/admin-settings/admin-settings').then(
            (m) => m.AdminSettings,
          ),
      },
      {
        path: 'profile/password',
        title: 'Đổi mật khẩu · Learning Hub',
        data: { breadcrumb: { label: 'Đổi mật khẩu' } },
        loadComponent: () =>
          import('./features/change-password/change-password').then(
            (m) => m.ChangePassword,
          ),
      },
      {
        path: 'profile',
        title: 'Hồ sơ · Learning Hub',
        data: { breadcrumb: { label: 'Hồ sơ cá nhân' } },
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () =>
          import('./features/profile/profile').then((m) => m.Profile),
      },
    ],
  },

  { path: '**', redirectTo: 'documents' },
];
