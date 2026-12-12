import {
  Controller,
  Delete,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { DocumentsService } from '../documents/documents.service';
import { ListDocumentsQueryDto } from '../documents/dto/list-documents-query.dto';

/**
 * Tài liệu bị sinh viên báo lỗi: /api/admin/reports/*
 * Duyệt / xoá tài liệu vẫn dùng /api/admin/documents/*.
 */
@Controller('admin/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminReportsController {
  constructor(private readonly documentsService: DocumentsService) {}

  /** GET /api/admin/reports — tài liệu bị báo lỗi, gộp theo tài liệu */
  @Get()
  findAll(@Query() query: ListDocumentsQueryDto) {
    return this.documentsService.findReports(query);
  }

  /** DELETE /api/admin/reports/:documentId — bỏ qua mọi báo lỗi của tài liệu */
  @Delete(':documentId')
  dismiss(@Param('documentId') documentId: string) {
    return this.documentsService.dismissReports(documentId);
  }
}
