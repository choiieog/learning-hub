# backend-app — Learning Hub API

NestJS 12 (Express 5) + Prisma 7 + PostgreSQL. Prefix toàn bộ route: `/api`, response bọc `{ success, data }`.

## Chạy local

```bash
npm ci
cp .env.example .env      # sửa DATABASE_URL trỏ tới PostgreSQL
npx prisma migrate deploy # hoặc: npm run db:migrate
npm run db:seed           # admin@learninghub.local / Admin@12345 + 5 môn học
npm run start:dev         # http://localhost:3000/api
```

Biến môi trường quan trọng: `DATABASE_URL`, `JWT_*`, `APP_URL`, `UPLOAD_DIR`, `MAX_UPLOAD_SIZE_MB`, `MAIL_DRIVER`, `STORAGE_DRIVER`,
`RATE_LIMIT_*` (giới hạn request theo IP), `TRUST_PROXY` (bật khi chạy sau reverse proxy).
`MAIL_DRIVER=console` (mặc định) in link xác thực email ra log; `MAIL_DRIVER=smtp` gửi thật qua nodemailer
(`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` — xem `.env.example`).
`STORAGE_DRIVER=local` (mặc định) ghi file vào `UPLOAD_DIR` và phục vụ ở `/api/files/...`; các driver cloud chưa viết
nên giá trị khác sẽ báo lỗi ngay lúc khởi động (xem `src/infra/storage/README.md`).

## Kiểm tra

```bash
npm run build           # nest build
npx tsc --noEmit -p tsconfig.json
npx oxlint src/
npm test                # unit test (jest ESM, không cần database)
npm run test:e2e        # tự tạo/reset database `<DATABASE_URL>_test` (hoặc E2E_DATABASE_URL) + migrate, rồi chạy e2e
```

## Trạng thái module

| Module | Trạng thái |
| --- | --- |
| `auth` | ✅ đăng ký, xác thực email, đăng nhập, refresh, đổi mật khẩu, quên/đặt lại mật khẩu |
| `documents` | ✅ danh sách, chi tiết + đếm view, đăng, `GET /mine`, duyệt / từ chối (từ chối = xoá hẳn), xoá hẳn (cascade rating) |
| `uploads` | ✅ `POST /api/uploads` — validate rồi ghi qua `StorageService`, PDF/DOCX/PPTX, ≤ 20MB |
| `infra/storage` | 🟢 `StorageService` + driver `local`, `cloudinary`; `s3` chưa viết |
| `subjects` | ✅ đọc công khai + thêm/xoá hẳn (chặn khi môn còn tài liệu) |
| `users` | ✅ hồ sơ cá nhân, avatar, khung avatar, danh sách cho admin, cảnh báo (tự khoá ở lần 3); còn API `GET /api/users/:id` nhưng chưa có route/page frontend gọi API này |
| `admin` | ✅ duyệt/từ chối/xoá bài, overview, môn học, tài khoản + cảnh báo |
| `infra/mail` | ✅ `console` + `smtp` (nodemailer) gửi email xác thực |
| `notifications` | ✅ duyệt/từ chối/xoá/cảnh báo, đọc tin, xoá tin cá nhân; admin gửi & thu hồi thông báo chung — xem `src/modules/notifications/README.md` |
| `ratings` | ✅ đánh giá 1–5 sao + nhận xét, upsert theo người dùng, chỉ tài liệu đã duyệt — xem `src/modules/ratings/README.md` |
| `gamification` | ✅ EXP/level theo sự kiện (`ExpLog`), bảng xếp hạng `GET /api/leaderboard` — xem `src/modules/gamification/README.md` |
| `settings` | ✅ bật/tắt đăng tài liệu (`document.uploadsEnabled`), admin đọc/ghi qua `/api/admin/settings` — xem `src/modules/settings/README.md` |

Chi tiết việc còn thiếu: xem README của từng module trong `src/modules/`.
