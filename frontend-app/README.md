# Learning Hub — Frontend

Ứng dụng frontend của Learning Hub, xây dựng bằng Angular 21. Đây là SPA dành cho khách, người dùng đã đăng nhập và quản trị viên; các trang được tải theo route bằng lazy loading.

## Yêu cầu

- Node.js tương thích với Angular CLI 21.
- npm 11 (phiên bản khai báo trong `package.json`).
- Backend NestJS chạy tại `http://127.0.0.1:3000` khi dùng cấu hình proxy mặc định.

## Chạy ứng dụng

Từ thư mục `frontend-app`:

```bash
npm ci
npm start
```

Mở `http://localhost:4200`. Dev server proxy các request `/api` tới backend tại `http://127.0.0.1:3000`, cấu hình trong `proxy.conf.json`. Nếu backend chạy ở địa chỉ khác, cập nhật target tại đó. Frontend dùng `/api` làm base URL để tránh gọi API cross-origin trực tiếp.

## Chức năng hiện có

- **Khách và xác thực:** trang giới thiệu; đăng ký, đăng nhập, xác minh email, quên và đặt lại mật khẩu.
- **Người dùng:** dashboard; thư viện, chi tiết và xem tài liệu; tải tài liệu lên; danh sách tài liệu đã chia sẻ; hồ sơ cá nhân và đổi mật khẩu; bảng xếp hạng; thông báo; trợ lý AI dạng panel được gắn trong layout.
- **Quản trị:** dashboard, quản lý môn học, duyệt tài liệu, xem báo cáo tài liệu, quản lý tài khoản, gửi thông báo chung, cấu hình hệ thống và hồ sơ quản trị.
- **Giao diện dùng chung:** layouts theo vai trò, guard/interceptor, avatar, hộp thoại xác nhận, thông báo giao diện và các thành phần trình bày tài liệu.

Route là nguồn tham chiếu cho quyền truy cập: nhóm user dùng `authGuard` và `studentGuard`; nhóm admin dùng `authGuard` và `adminGuard`; nhóm xác thực dùng `guestGuard`. Chi tiết route nằm trong `src/app/app.routes.ts`.

## Lệnh thường dùng

```bash
npm start       # chạy Angular dev server
npm run build   # build production
npm run watch   # build development và theo dõi thay đổi
npm test        # chạy unit tests bằng Angular unit-test builder / Vitest
```

Không có script `e2e` hoặc framework end-to-end được cấu hình trong package hiện tại. Angular CLI cũng có thể được gọi trực tiếp qua `npx ng <command>`.

## Cấu trúc mã nguồn

- `src/app/core/`: services, models, guards, interceptors, validators, tiện ích và cấu hình API.
- `src/app/features/`: các màn hình theo nghiệp vụ (auth, tài liệu, hồ sơ, admin, thông báo...).
- `src/app/layouts/`: khung giao diện cho khách, user và admin.
- `src/app/shared/`: UI và component dùng chung.
- `public/`: tài nguyên tĩnh; `src/styles.css`: style toàn cục.

Các thư viện đáng chú ý: Angular Router/Forms, RxJS, Tailwind CSS, GSAP, Lottie, PDF.js, `docx-preview` và `pptx-preview` để hỗ trợ hiển thị tài liệu.

## Cấu hình liên quan

- `proxy.conf.json`: chuyển tiếp `/api` tới backend khi phát triển.
- `src/app/core/constants/api.constants.ts`: base URL `/api` và khóa lưu thông tin user hiển thị trong localStorage. Access token được giữ trong memory, refresh token dùng cookie HttpOnly theo thiết kế frontend.
- `angular.json`: cấu hình build, test, tài nguyên PDF worker và giới hạn kích thước bundle/style.

README này mô tả frontend; hướng dẫn khởi chạy backend và cơ sở dữ liệu nằm trong tài liệu của `backend-app` và repo gốc.
