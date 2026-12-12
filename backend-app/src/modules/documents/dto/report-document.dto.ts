/** Body của POST /api/documents/:id/reports */

import { IsString, MaxLength, MinLength } from 'class-validator';

export class ReportDocumentDto {
  /** Mô tả lỗi gặp phải — bắt buộc, đủ cụ thể để admin kiểm tra. */
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason: string;
}
