# src/infra/storage

Lớp trừu tượng lưu file: nghiệp vụ (`UploadsService`) chỉ gọi `StorageService`, còn nơi lưu thật
do `STORAGE_DRIVER` quyết định.

> **Trạng thái: đã có driver `local` (mặc định) và `cloudinary`.** Driver `s3` chưa làm —
> đặt `STORAGE_DRIVER=s3` sẽ **fail fast** lúc bootstrap thay vì âm thầm ghi ra đĩa,
> vì file trên đĩa sẽ mất khi deploy lại.
>
> Đặt `STORAGE_DRIVER=cloudinary` thì cần `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`,
> `CLOUDINARY_API_SECRET` (và tuỳ chọn `CLOUDINARY_FOLDER`). Thiếu biến nào backend báo đúng
> tên biến đó lúc khởi động.

## File

```
storage/
├── storage.module.ts        # @Global; chọn driver theo STORAGE_DRIVER
├── storage.service.ts       # cổng duy nhất: upload() / remove()
├── storage.types.ts         # StorageDriver, StoredFile, StorageUploadInput, token STORAGE_DRIVER
└── drivers/
    ├── local.driver.ts      # ghi vào UPLOAD_DIR, trả url /api/files/<folder>/<uuid>.<ext>
    └── cloudinary.driver.ts # upload private, trả cùng dạng url /api/files/...
```

## Interface

```ts
export interface StorageDriver {
  readonly name: string;
  upload(input: StorageUploadInput, folder: UploadFolder): Promise<StoredFile>;
  remove(publicId: string): Promise<void>;
  read?(publicId: string): Promise<{ buffer: Buffer; mimeType?: string }>; // đọc lại nội dung
}

export interface StoredFile {
  url: string; // dùng ngay trong <a href> / <img src>, đi qua proxy /api
  publicId: string; // khoá để xoá: "<folder>/<file>"
  name: string; // tên gốc người dùng tải lên
  size: number;
  mimeType: string;
}
```

`UploadsService` kiểm tra thư mục, dung lượng, đuôi ↔ MIME trước khi gọi driver — driver chỉ ghi byte.

## Driver `local`

- Ghi `<UPLOAD_DIR>/<folder>/<uuid>.<ext>`; `FilesController` phục vụ với prefix `/api/files` (kiểm tra quyền: tài liệu phải đăng nhập mới tải được; tài liệu chờ duyệt chỉ tác giả/admin).
- Tên file do server sinh nên không phụ thuộc tên người dùng (không ghi đè, không path traversal).
- `remove(publicId)` chặn `../` (publicId có thể đến từ client khi xoá) và idempotent (`force: true`).
- Mất file khi deploy lại / ổ đĩa ephemeral — đây là lý do cần driver cloud trước khi lên production.

## Driver `cloudinary`

- Upload `type: private`: URL Cloudinary không tải được nếu không có chữ ký, nên tài liệu chờ duyệt
  không lộ qua link trực tiếp.
- `url` trả về vẫn là `/api/files/<folder>/<name>`; `FilesController` kiểm tra quyền như cũ rồi mới
  đọc nội dung qua URL có chữ ký hạn 5 phút. File cũ còn trên đĩa vẫn phục vụ được (đĩa được thử trước).
- `publicId` lưu dạng `<resource_type>:<public_id>` (ảnh dùng `image`, PDF/DOCX/PPTX dùng `raw`),
  vì Cloudinary cần resource type khi xoá/đọc mà DB chỉ có một cột.
- Ảnh (avatars) dùng `resource_type=image` và tách `format`; file thô giữ đuôi trong `public_id`.
- Trích text cho AI đọc qua `StorageService.readBytes`, nên chạy được với cả hai driver.

## Thêm driver cloud khác (S3…)

1. Cài SDK (`cloudinary` hoặc `@aws-sdk/client-s3`).
2. Tạo `drivers/<tên>.driver.ts` implements `StorageDriver` (upload trả `url` công khai + `publicId`).
3. Thêm nhánh trong `storage.module.ts` và biến môi trường vào `.env.example`.
4. Đặt `STORAGE_DRIVER=<tên>` — không cần sửa `UploadsService` hay bất kỳ module nào khác.
5. URL tài liệu cũ vẫn nằm trên storage cũ → cần migrate dữ liệu hoặc giữ 2 driver đọc song song.
