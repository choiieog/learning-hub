import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { AdminOverviewService } from './admin-overview.service';
import { AiChatService } from './ai-chat.service';
import { AiController } from './ai.controller';
import { AiIndexService } from './ai-index.service';
import { AiReviewService } from './ai-review.service';
import { AiSearchService } from './ai-search.service';
import { GeminiClient } from './gemini.client';
import { StudentProfileService } from './student-profile.service';

/**
 * Trợ lý AI.
 *
 * - `AiIndexService`: index tài liệu đã duyệt (DocumentsModule gọi sau khi duyệt).
 * - `AiSearchService`: top-k tài liệu theo ngữ nghĩa (pgvector).
 * - `AiChatService`: RAG + stream + lịch sử/hạn mức, phục vụ `AiController`.
 * - `AiReviewService`: kiểm tra tài liệu trước khi duyệt (AdminModule gọi).
 */
@Module({
  imports: [PrismaModule],
  controllers: [AiController],
  providers: [
    GeminiClient,
    AiIndexService,
    AiSearchService,
    AiChatService,
    AiReviewService,
    StudentProfileService,
    AdminOverviewService,
  ],
  exports: [GeminiClient, AiIndexService, AiSearchService, AiReviewService],
})
export class AiModule {}
