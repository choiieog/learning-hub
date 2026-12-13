import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import configuration from '../../config/configuration';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AiReviewService } from '../ai/review/ai-review.service';
import { DocumentsService } from '../documents/documents.service';
import { ListDocumentsQueryDto } from '../documents/dto/list-documents-query.dto';
import { RejectDocumentDto } from './dto/reject-document.dto';
import { RemoveDocumentDto } from './dto/remove-document.dto';

const rateLimit = configuration().rateLimit;

/** Phê duyệt bài viết: /api/admin/documents/* */
@Controller('admin/documents')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminDocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly aiReview: AiReviewService,
  ) {}

  /** GET /api/admin/documents?status=PENDING — hàng chờ duyệt */
  @Get()
  findAll(@Query() query: ListDocumentsQueryDto) {
    return this.documentsService.findForModeration(query);
  }

  /**
   * POST /api/admin/documents/:id/review — AI đọc tài liệu và trả gợi ý có cấu trúc.
   * Chỉ chạy khi admin bấm, không tự duyệt/từ chối; giới hạn theo IP để tránh spam chi phí.
   */
  @Post(':id/review')
  @HttpCode(200)
  @RateLimit({
    limit: rateLimit.aiChat.limit,
    windowMs: rateLimit.aiChat.windowMs,
    message: 'Bạn gọi AI kiểm tra quá nhanh. Vui lòng chờ một chút rồi thử lại.',
  })
  review(@Param('id') id: string) {
    return this.aiReview.review(id);
  }

  /** PATCH /api/admin/documents/:id/approve */
  @Patch(':id/approve')
  approve(@Param('id') id: string) {
    return this.documentsService.approve(id);
  }

  /** PATCH /api/admin/documents/:id/reject — từ chối = xoá hẳn, lý do gửi cho tác giả */
  @Patch(':id/reject')
  reject(@Param('id') id: string, @Body() dto: RejectDocumentDto) {
    return this.documentsService.reject(id, dto.reason);
  }

  /** DELETE /api/admin/documents/:id — xóa tài liệu vi phạm */
  @Delete(':id')
    remove(@Param('id') id: string, @Body() dto: RemoveDocumentDto) {
      return this.documentsService.removeByAdmin(id, dto.reason ?? null);
    }
}
