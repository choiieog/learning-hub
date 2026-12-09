import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

/** Query của GET /api/ai/search. */
export class AiSearchQueryDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'q phải là chuỗi' })
  @Length(2, 200, { message: 'q phải từ 2 đến 200 ký tự' })
  q: string;

  /** Lọc trong một môn học. */
  @IsOptional()
  @IsUUID('4', { message: 'subjectId không hợp lệ' })
  subjectId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit phải lớn hơn hoặc bằng 1' })
  @Max(10, { message: 'limit tối đa 10' })
  limit?: number;
}
