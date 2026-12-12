import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RemoveDocumentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}