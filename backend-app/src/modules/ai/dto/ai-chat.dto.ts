import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

/** Body của POST /api/ai/chat. */
export class AiChatDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'message phải là chuỗi' })
  @Length(2, 2000, { message: 'message phải từ 2 đến 2000 ký tự' })
  message: string;
}
