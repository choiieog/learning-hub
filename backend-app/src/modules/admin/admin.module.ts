import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { DocumentsModule } from '../documents/documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { SubjectsModule } from '../subjects/subjects.module';
import { UsersModule } from '../users/users.module';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminDocumentsController } from './admin-documents.controller';
import { AdminNotificationsController } from './admin-notifications.controller';
import { AdminReportsController } from './admin-reports.controller';
import { AdminService } from './admin.service';
import { AdminSubjectsController } from './admin-subjects.controller';
import { AdminUsersController } from './admin-users.controller';

/**
 * Toàn bộ endpoint admin nằm ở đây, prefix /api/admin.
 * Controller chỉ điều phối — nghiệp vụ vẫn nằm trong service của module tương ứng.
 * Bảo vệ: @UseGuards(JwtAuthGuard, RolesGuard) + @Roles(Role.ADMIN) ở từng controller.
 */
@Module({
  imports: [
    UsersModule,
    SubjectsModule,
    DocumentsModule,
    NotificationsModule,
    SettingsModule,
    AiModule, // AI kiểm tra tài liệu trước khi duyệt (POST /api/admin/documents/:id/review)
  ],
  controllers: [
    AdminDashboardController,
    AdminDocumentsController,
    AdminNotificationsController,
    AdminReportsController,
    AdminSubjectsController,
    AdminUsersController,
  ],
  providers: [AdminService],
})
export class AdminModule {}
