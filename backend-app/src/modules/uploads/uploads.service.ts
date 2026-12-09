import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { extname } from 'node:path';
import {
  MIME_BY_EXTENSION,
  UPLOAD_FOLDERS,
  type UploadFolder,
  matchesFileSignature,
  maxUploadSizeBytes,
} from '../../common/constants/upload.constants';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import type { StoredFile } from '../../infra/storage/storage.types';
import type { UploadedFileLike } from './uploads.controller';

/**
 * Multer/busboy giải mã tên file trong multipart theo latin1, nên tên có dấu
 * tiếng Việt (UTF-8) bị lệch thành "Bá» cÅ©u...". Chỉ giải mã lại khi chuỗi gốc
 * còn nằm trong latin1 và kết quả là UTF-8 hợp lệ, để tên ASCII giữ nguyên.
 */
export function decodeUploadFileName(name: string): string {
  // Ký tự ngoài latin1 nghĩa là tên đã đúng sẵn, không giải mã lại.
  if ([...name].some((char) => (char.codePointAt(0) ?? 0) > 0xff)) {
    return name;
  }

  const decoded = Buffer.from(name, 'latin1').toString('utf8');

  return decoded.includes('\uFFFD') ? name : decoded;
}

/**
 * Kiểm tra file tải lên (thư mục, dung lượng, đuôi ↔ MIME, chữ ký nhị phân) rồi giao
 * việc lưu cho `StorageService`.
 *
 * Metadata được ghi vào bảng `UploadedFile`: đó là nguồn sự thật cho name/size/mimeType.
 * Body tạo tài liệu chỉ được tham chiếu `publicId` đã có trong bảng này, nên client
 * không tự khai được metadata sai.
 *
 * Nơi lưu thật do `STORAGE_DRIVER` quyết định (hiện có `local`); service này không biết
 * file nằm ở đĩa hay cloud nên đổi driver không phải sửa nghiệp vụ.
 */
@Injectable()
export class UploadsService {
  private readonly maxSizeBytes = maxUploadSizeBytes();

  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  async upload(
    file: UploadedFileLike | undefined,
    folder: string,
    ownerId: string,
  ): Promise<StoredFile> {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException(
        'Thiếu file — gửi multipart với field tên "file".',
      );
    }

    if (!UPLOAD_FOLDERS.includes(folder as UploadFolder)) {
      throw new BadRequestException(
        `Thư mục không hợp lệ, chỉ nhận: ${UPLOAD_FOLDERS.join(', ')}.`,
      );
    }

    if (file.size > this.maxSizeBytes) {
      throw new PayloadTooLargeException(
        `File vượt quá ${Math.round(this.maxSizeBytes / 1024 / 1024)}MB.`,
      );
    }

    const originalName = decodeUploadFileName(file.originalname);
    const extension = extname(originalName).slice(1).toLowerCase();
    const expectedMimeType = MIME_BY_EXTENSION[extension];
    if (!expectedMimeType) {
      throw new BadRequestException(
        'Chỉ nhận file PDF, DOCX, PPTX (tài liệu) hoặc PNG, JPG, WEBP (ảnh).',
      );
    }

    // Đuôi file phải khớp MIME thật để không nhận .exe đổi tên thành .pdf.
    if (file.mimetype !== expectedMimeType) {
      throw new BadRequestException(
        `Nội dung file không khớp định dạng .${extension} (nhận ${file.mimetype}).`,
      );
    }

    // Đuôi + MIME đều do client khai, nên kiểm luôn chữ ký nhị phân của nội dung
    // (DOCX/PPTX còn phải có entry word/ hoặc ppt/ bên trong container ZIP).
    if (!matchesFileSignature(extension, file.buffer)) {
      throw new BadRequestException(
        `Nội dung file không phải ${extension.toUpperCase()} thật — file có thể đã bị đổi đuôi.`,
      );
    }

    const stored = await this.storage.upload(
      {
        buffer: file.buffer,
        originalName,
        mimeType: expectedMimeType,
      },
      folder as UploadFolder,
    );

    await this.prisma.uploadedFile.create({
      data: {
        publicId: stored.publicId,
        url: stored.url,
        name: stored.name,
        size: stored.size,
        mimeType: stored.mimeType,
        folder,
        ownerId,
      },
    });

    return stored;
  }
}
