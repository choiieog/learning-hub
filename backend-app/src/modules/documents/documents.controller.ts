import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import configuration from '../../config/configuration';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateDocumentDto } from './dto/create-document.dto';
import { ReportDocumentDto } from './dto/report-document.dto';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';
import { DocumentsService } from './documents.service';

const rateLimit = configuration().rateLimit;

/**
 * Tài liệu phía người dùng: /api/documents/*
 * Duyệt / từ chối / xóa vi phạm nằm ở modules/admin/admin-documents.controller.ts
 */
@Controller('documents')
@UseGuards(JwtAuthGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  /** GET /api/documents — chỉ tài liệu APPROVED, hỗ trợ tìm kiếm + lọc nhiều lựa chọn */
  @Get()
  findAll(
    @Query() query: ListDocumentsQueryDto,
    @CurrentUser('id') viewerId: string,
  ) {
    return this.documentsService.findAll(query, viewerId);
  }

  /**
   * GET /api/documents/mine — tài liệu tôi đã chia sẻ (mọi trạng thái).
   * Phải khai báo TRƯỚC ':id', nếu không Nest sẽ hiểu "mine" là id.
   */
  @Get('mine')
  findMine(@CurrentUser('id') userId: string, @Query() query: ListDocumentsQueryDto) {
    return this.documentsService.findMine(userId, query);
  }

  /**
   * GET /api/documents/:id — chi tiết.
   * Mỗi lượt xem được ghi nhận tại đây (xem DocumentsService.findOneAndRegisterView).
   */
  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() viewer: AuthenticatedUser) {
    return this.documentsService.findOneAndRegisterView(id, viewer);
  }

  /** POST /api/documents — đăng tài liệu, vào trạng thái PENDING chờ admin duyệt */
  @Post()
  @RateLimit({
    limit: rateLimit.documentCreate.limit,
    windowMs: rateLimit.documentCreate.windowMs,
    message: 'Bạn đăng tài liệu quá nhanh. Vui lòng thử lại sau ít phút.',
  })
  create(@CurrentUser('id') authorId: string, @Body() dto: CreateDocumentDto) {
    return this.documentsService.create(authorId, dto);
  }

  /**
   * POST /api/documents/:id/reports — sinh viên báo lỗi tài liệu (file hỏng,
   * nội dung sai...). Admin xem danh sách tại GET /api/admin/reports.
   */
  @Post(':id/reports')
  @RateLimit({
    limit: rateLimit.documentCreate.limit,
    windowMs: rateLimit.documentCreate.windowMs,
    message: 'Bạn gửi báo lỗi quá nhanh. Vui lòng thử lại sau ít phút.',
  })
  report(
    @Param('id') id: string,
    @CurrentUser('id') reporterId: string,
    @Body() dto: ReportDocumentDto,
  ) {
    return this.documentsService.report(id, reporterId, dto.reason);
  }

  /**
   * POST /api/documents/:id/download — trừ 1 lượt tải rồi trả tệp cho client.
   * Hết lượt thì trả 403 kèm code `NO_DOWNLOAD_CREDITS` để UI mở popup hướng dẫn.
   */
  @Post(':id/download')
  download(@Param('id') id: string, @CurrentUser() viewer: AuthenticatedUser) {
    return this.documentsService.registerDownload(id, viewer);
  }

  /** DELETE /api/documents/:id — sinh viên tự xoá hẳn tài liệu của mình */
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser('id') userId: string) {
    return this.documentsService.removeOwn(id, userId);
  }
}
