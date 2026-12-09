# Learning Hub — Hệ thống chia sẻ tài liệu học tập

Ứng dụng web hỗ trợ sinh viên đăng tải, tìm kiếm và trao đổi tài liệu học tập theo môn học, tích hợp quy trình kiểm duyệt nội dung và trợ lý AI hỏi đáp dựa trên kho tài liệu của hệ thống (RAG).

## Công nghệ sử dụng

| Thành phần | Công nghệ | 
| ----- | ----- | 
| **Frontend** (`frontend-app`) | Angular 21 (Standalone Components, Signals), Tailwind CSS v4, Vitest | 
| **Backend** (`backend-app`) | NestJS 12 (Express 5), TypeScript, Prisma 7, Jest | 
| **Cơ sở dữ liệu** | PostgreSQL + extension `pgvector` (tìm kiếm vector HNSW) | 
| **Lưu trữ & Mail** | Cloudinary / Local Storage (`/api/files/...`), Nodemailer (SMTP / Console) | 
| **Trợ lý AI** | Google Gemini API (`gemini-embedding-001` & `gemini-3.5-flash-lite`) | 

## Chức năng chính

### 1. Xác thực & Phân quyền

* Đăng ký tài khoản, xác thực qua email, đăng nhập/làm mới phiên (JWT Access & Refresh Token).

* Đổi mật khẩu và khôi phục mật khẩu qua email (token sử dụng một lần, hiệu lực 1 giờ).

* Phân quyền rõ ràng giữa **Sinh viên** và **Quản trị viên (Admin)**.

### 2. Quản lý & Tra cứu tài liệu

* Xem danh sách tài liệu công khai, tìm kiếm theo từ khóa, lọc theo môn học và sắp xếp.

* Xem chi tiết tài liệu, thống kê lượt xem (`viewCount`) và **xem trước trực tiếp file PDF/DOCX trên trình duyệt**.

* Đăng tải tài liệu mới (1–3 tệp đính kèm/bài) và theo dõi trạng thái duyệt trong mục **Tài liệu đã chia sẻ**.

### 3. Quản trị & Kiểm duyệt (Admin)

* Duyệt, từ chối (kèm lý do) hoặc xóa tài liệu; hỗ trợ xem trước nội dung file trước khi duyệt.

* **Hỗ trợ kiểm duyệt bằng AI:** Tự động tóm tắt nội dung, phát hiện mô tả lệch nội dung, cảnh báo thiếu thông tin hoặc tài liệu trùng lặp.

* Gửi/thu hồi thông báo hệ thống; sinh viên nhận thông báo trực tiếp qua chuông thông báo và trang `/notifications`.

### 4. Trợ lý AI hỏi đáp tài liệu (RAG)

* Nút trò chuyện nhanh ở góc màn hình, hỗ trợ hỏi đáp bằng tiếng Việt với phản hồi dạng stream.

* Chỉ truy xuất ngữ cảnh từ các tài liệu **đã được duyệt**, đính kèm thẻ trích dẫn dẫn trực tiếp tới `/documents/:id`.

* Lưu lịch sử hội thoại theo từng tài khoản và giới hạn lượt hỏi theo ngày.

## Hướng dẫn cài đặt và chạy dự án

### Cách 1: Chạy bằng Docker Compose (Khuyên dùng)

Yêu cầu máy đã cài đặt Docker và Docker Compose:

```
# Khởi chạy toàn bộ hệ thống (PostgreSQL, Backend, Frontend)
docker compose up --build

# (Tuỳ chọn) Khởi tạo dữ liệu mẫu: tài khoản admin và 5 môn học mặc định
docker compose run --rm migrate npm run db:seed

```

* **Frontend:** http://localhost:8080

* **Backend API:** http://localhost:3000/api

* **Tài khoản Admin mặc định (sau khi chạy seed):** `admin@learninghub.local` / `Admin@12345`

> **Lưu ý cấu hình:** Mặc định `MAIL_DRIVER=console` sẽ in đường dẫn xác thực email trực tiếp ra log của backend. Để sử dụng trợ lý AI và lưu trữ đám mây, cần bổ sung `GEMINI_API_KEY` cùng thông tin cấu hình Cloudinary trong tệp `.env` (nếu chưa cấu hình, hệ thống có thể sử dụng lưu trữ cục bộ và các chức năng còn lại vẫn hoạt động bình thường).

### Cách 2: Chạy trực tiếp trên máy (Local Development)

Yêu cầu Node.js và PostgreSQL (đã bật extension `vector`):

**1. Khởi chạy Backend:**

```
cd backend-app
npm ci
cp .env.example .env        # Cập nhật DATABASE_URL, Cloudinary và GEMINI_API_KEY
npm run db:migrate          # Chạy database migration
npm run db:seed             # Tạo tài khoản admin và dữ liệu môn học mẫu
npm run start:dev           # Chạy tại http://localhost:3000/api

```

**2. Khởi chạy Frontend:**

```
cd frontend-app
npm ci
npm start                   # Chạy tại http://localhost:4200

```

## Kiểm thử (Testing)

```
cd backend-app
npm run lint                # Kiểm tra cú pháp & lint
npm test                    # Chạy Unit Test
npm run test:e2e            # Chạy End-to-End Test (tự động tạo DB test)

```