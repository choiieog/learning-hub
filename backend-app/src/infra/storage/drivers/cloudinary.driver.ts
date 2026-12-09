import { Injectable, Logger } from '@nestjs/common';
import { v2 as cloudinary, type UploadApiOptions } from 'cloudinary';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { UPLOAD_URL_PREFIX, type UploadFolder } from '../../../common/constants/upload.constants';
import type {
  StorageDriver,
  StorageUploadInput,
  StoredFile,
  StoredFileContent,
} from '../storage.types';

/** Biến môi trường của driver Cloudinary. */
export interface CloudinarySettings {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Tiền tố `public_id`, để một tài khoản Cloudinary dùng cho nhiều môi trường. */
  folder: string;
}

/** Đọc cấu hình; thiếu biến nào thì báo đúng tên biến đó lúc khởi động. */
export function cloudinarySettingsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): CloudinarySettings {
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim() ?? '';
  const apiKey = env.CLOUDINARY_API_KEY?.trim() ?? '';
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim() ?? '';

  const missing = [
    ['CLOUDINARY_CLOUD_NAME', cloudName],
    ['CLOUDINARY_API_KEY', apiKey],
    ['CLOUDINARY_API_SECRET', apiSecret],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(
      `STORAGE_DRIVER=cloudinary cần ${missing.join(', ')}. ` +
        'Điền các biến này trong backend-app/.env (hoặc secret của máy chủ) rồi khởi động lại.',
    );
  }

  return {
    cloudName,
    apiKey,
    apiSecret,
    folder: (env.CLOUDINARY_FOLDER?.trim() || 'learning-hub').replace(/^\/+|\/+$/g, ''),
  };
}

/**
 * `UploadedFile.publicId` lưu `<resource_type>:<cloud_public_id>`.
 * Cloudinary cần biết resource type khi xoá/đọc, mà DB chỉ có một cột nên ghi luôn vào khoá.
 */
export type CloudinaryResourceType = 'image' | 'raw';

export interface CloudinaryReference {
  resourceType: CloudinaryResourceType;
  /** `public_id` gửi Cloudinary: ảnh bỏ đuôi, raw giữ đuôi. */
  id: string;
  /** Chỉ ảnh mới tách đuôi ra làm `format`. */
  format: string;
}

/** Tách khoá đã lưu; dữ liệu cũ không có tiền tố được coi là raw. */
export function parseCloudinaryPublicId(publicId: string): CloudinaryReference {
  const separator = publicId.indexOf(':');
  const resourceType: CloudinaryResourceType =
    separator > 0 && publicId.slice(0, separator) === 'image' ? 'image' : 'raw';
  const rest = separator > 0 ? publicId.slice(separator + 1) : publicId;
  const lastDot = rest.lastIndexOf('.');
  const hasExtension = lastDot > rest.lastIndexOf('/');
  const extension = hasExtension ? rest.slice(lastDot + 1) : '';

  if (resourceType === 'raw' || !hasExtension) {
    return { resourceType, id: rest, format: '' };
  }

  return { resourceType, id: rest.slice(0, lastDot), format: extension };
}

/**
 * Lưu file trên Cloudinary.
 *
 * File tải lên Cloudinary ở chế độ **private**: URL công khai không tải được, phải có chữ ký.
 * Vì vậy `url` trả về vẫn là `/api/files/<folder>/<name>` như driver local, để `FilesController`
 * giữ nguyên phần kiểm tra quyền (tài liệu chờ duyệt chỉ tác giả/admin xem được) rồi mới
 * lấy nội dung từ Cloudinary bằng URL có chữ ký ngắn hạn.
 */
@Injectable()
export class CloudinaryStorageDriver implements StorageDriver {
  readonly name = 'cloudinary';

  private readonly logger = new Logger(CloudinaryStorageDriver.name);
  private readonly api = cloudinary;

  constructor(private readonly settings: CloudinarySettings = cloudinarySettingsFromEnv()) {
    this.api.config({
      cloud_name: settings.cloudName,
      api_key: settings.apiKey,
      api_secret: settings.apiSecret,
      secure: true,
    });
  }

  async upload(input: StorageUploadInput, folder: UploadFolder): Promise<StoredFile> {
    const extension = extname(input.originalName).slice(1).toLowerCase();
    const fileName = `${randomUUID()}.${extension}`;
    const baseId = `${this.settings.folder}/${folder}/${fileName}`;
    const resourceType: CloudinaryResourceType = folder === 'avatars' ? 'image' : 'raw';

    // Ảnh: `public_id` không kèm đuôi, đuôi nằm trong `format`. File thô (PDF/DOCX/PPTX):
    // đuôi là một phần của `public_id` vì Cloudinary không tách format cho raw.
    const options: UploadApiOptions = {
      resource_type: resourceType,
      type: 'private',
      asset_folder: `${this.settings.folder}/${folder}`,
      public_id: resourceType === 'image' ? baseId.slice(0, -(extension.length + 1)) : baseId,
      ...(resourceType === 'image' ? { format: extension } : {}),
      overwrite: false,
      invalidate: true,
    };

    await this.uploadBuffer(input.buffer, options);

    return {
      url: `${UPLOAD_URL_PREFIX}/${folder}/${fileName}`,
      publicId: `${resourceType}:${baseId}`,
      // Tên hiển thị là tên người dùng đã gửi; `fileName` (uuid) chỉ dùng cho đường dẫn lưu.
      name: input.originalName,
      size: input.buffer.length,
      mimeType: input.mimeType,
    };
  }

  async remove(publicId: string): Promise<void> {
    const { resourceType, id } = parseCloudinaryPublicId(publicId);

    try {
      const result = await this.api.uploader.destroy(id, {
        resource_type: resourceType,
        type: 'private',
        invalidate: true,
      });

      if (result.result !== 'ok' && result.result !== 'not found') {
        this.logger.warn(`Cloudinary không xoá được ${publicId}: ${result.result}`);
      }
    } catch (error) {
      // Cùng quy tắc với driver local: DB đã xoá row trước, file mồ côi chỉ ghi log.
      this.logger.warn(`Cloudinary lỗi khi xoá ${publicId}: ${errorMessage(error)}`);
    }
  }

  /** Tải nội dung qua URL có chữ ký hạn 5 phút; dùng cho FilesController và trích text AI. */
  async read(publicId: string): Promise<StoredFileContent> {
    const { resourceType, id, format } = parseCloudinaryPublicId(publicId);
    const url = this.api.utils.private_download_url(id, format, {
      resource_type: resourceType,
      type: 'private',
      attachment: false,
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`Cloudinary trả ${response.status} cho ${publicId}`);
    }

    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? undefined,
    };
  }

  private uploadBuffer(buffer: Buffer, options: UploadApiOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      const stream = this.api.uploader.upload_stream(options, (error) => {
        if (error) {
          reject(new Error(errorMessage(error)));
          return;
        }

        resolve();
      });

      Readable.from(buffer).pipe(stream);
    });
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
