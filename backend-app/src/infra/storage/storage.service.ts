import { Inject, Injectable, Logger } from '@nestjs/common';
import type { UploadFolder } from '../../common/constants/upload.constants';
import {
  STORAGE_DRIVER,
  type StorageDriver,
  type StorageUploadInput,
  type StoredFile,
} from './storage.types';

/**
 * Cổng duy nhất để lưu/xoá file. Business code (`UploadsService`) chỉ gọi service này,
 * nên đổi `STORAGE_DRIVER` không phải sửa nghiệp vụ.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(@Inject(STORAGE_DRIVER) private readonly driver: StorageDriver) {}

  get driverName(): string {
    return this.driver.name;
  }

  upload(input: StorageUploadInput, folder: UploadFolder): Promise<StoredFile> {
    return this.driver.upload(input, folder);
  }

  remove(publicId: string): Promise<void> {
    return this.driver.remove(publicId);
  }

  /**
   * Nội dung file theo `publicId`, để trích text cho AI trên driver không có đĩa cục bộ.
   * Driver không hỗ trợ đọc thì báo lỗi rõ thay vì trả dữ liệu rỗng.
   */
  async readBytes(publicId: string): Promise<Buffer> {
    const read = this.driver.read;

    if (!read) {
      throw new Error(`Storage driver "${this.driver.name}" không đọc được file theo publicId.`);
    }

    const content = await read.call(this.driver, publicId);

    return content.buffer;
  }

  /**
   * Xoá nhiều file, bỏ qua lỗi từng file: dữ liệu DB mới là nguồn sự thật, file mồ côi
   * không được làm hỏng request đã commit.
   */
  async removeMany(publicIds: (string | null)[]): Promise<void> {
    for (const publicId of publicIds) {
      if (!publicId) {
        continue;
      }

      try {
        await this.driver.remove(publicId);
      } catch (error) {
        this.logger.warn(`Không xoá được file ${publicId}: ${String(error)}`);
      }
    }
  }
}
