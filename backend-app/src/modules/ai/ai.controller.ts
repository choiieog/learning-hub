import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import configuration from '../../config/configuration';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AiChatService, citedHits } from './chat/ai-chat.service';
import { AiSearchService } from './search/ai-search.service';
import { AiChatDto } from './dto/ai-chat.dto';
import { AiHistoryQueryDto } from './dto/ai-history-query.dto';
import { AiSearchQueryDto } from './dto/ai-search-query.dto';

const rateLimit = configuration().rateLimit;
const aiConfig = configuration().ai;

/**
 * Trợ lý AI phía người dùng: /api/ai/*
 *
 * `/search` chỉ trả tài liệu liên quan (không gọi model trả lời) — dùng cho trang
 * tìm kiếm; `/chat` là RAG có trích dẫn, stream bằng SSE. Lỗi trước khi mở stream
 * (thiếu key, hết hạn mức, validation) vẫn trả JSON chuẩn với mã 503/429/400.
 */
@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(
    private readonly chat: AiChatService,
    private readonly search: AiSearchService,
  ) {}

  /** GET /api/ai/search?q=...&subjectId=...&limit=6 */
  @Get('search')
  async findDocuments(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AiSearchQueryDto,
  ) {
    const items = await this.search.search(query.q, {
      limit: query.limit ?? aiConfig.topK,
      subjectId: query.subjectId ?? null,
      includePending: user.role === Role.ADMIN,
    });

    return {
      query: query.q,
      // `context` chỉ dùng để dựng prompt; không gửi xuống client cho nhẹ payload.
      items: items.map(({ documentId, title, subject, score, documentStatus, snippet }) => ({
        documentId,
        title,
        subject,
        score,
        documentStatus,
        snippet,
      })),
    };
  }

  /**
   * POST /api/ai/chat — stream SSE:
   *   data: {"type":"delta","text":"..."}
   *   data: {"type":"done","citations":[...],"messageId":"..."}
   *   data: {"type":"error","message":"..."}
   */
  @Post('chat')
  @HttpCode(200)
  @RateLimit({
    limit: rateLimit.aiChat.limit,
    windowMs: rateLimit.aiChat.windowMs,
    message: 'Bạn hỏi trợ lý AI quá nhanh. Vui lòng chờ một chút rồi thử lại.',
  })
  async sendMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AiChatDto,
    @Res() res: Response,
  ): Promise<void> {
    // Chuẩn bị trước khi gửi header: lỗi 503/429 vẫn đi qua HttpExceptionFilter.
    const prepared = await this.chat.prepare(user, dto.message);

    startSse(res);

    let answer = '';

    try {
      if (prepared.fixedAnswer) {
        // Luồng báo lỗi của sinh viên: câu trả lời do backend viết, không gọi model.
        answer = prepared.fixedAnswer;
        sendEvent(res, 'delta', { text: answer });
      } else {
        for await (const text of this.chat.streamAnswer(prepared)) {
          answer += text;
          sendEvent(res, 'delta', { text });
        }
      }

      if (!answer.trim()) {
        answer = 'Trợ lý AI không trả về nội dung. Bạn thử hỏi lại ngắn gọn hơn nhé.';
        sendEvent(res, 'delta', { text: answer });
      }

      // Card chỉ hiện tài liệu câu trả lời thực sự dẫn `[n]` — câu chào hỏi hay câu ngoài
      // chủ đề không kéo theo "tài liệu liên quan" nào.
      // Báo lỗi tài liệu: luôn trả card, kể cả khi model quên dẫn `[n]`.
      // Sinh viên: một card (mở trang thư viện). Admin: tối đa ba card (mở đúng thẻ báo lỗi).
      const citations = prepared.report
        ? prepared.citations.slice(0, prepared.report === 'admin' ? 3 : 1)
        : citedHits(answer, prepared.citations);
      const { assistantMessageId } = await this.chat.saveExchange(
        user.id,
        dto.message,
        answer,
        prepared.confirmDocumentId
          ? [prepared.confirmDocumentId]
          : citations.map((citation) => citation.documentId),
        {
          intent: prepared.report
            ? prepared.report === 'admin'
              ? 'admin-report'
              : 'report'
            : prepared.confirmDocumentId
              ? 'report-confirm'
              : undefined,
          reportReason: prepared.reportReason,
        },
      );

      sendEvent(res, 'done', {
        messageId: assistantMessageId,
        // Frontend đổi đích của card theo vai trò người hỏi.
        ...(prepared.report
          ? { intent: prepared.report === 'admin' ? 'admin-report' : 'report' }
          : {}),
        // Lý do sinh viên đã nêu trong chat: form báo lỗi của card điền sẵn câu này.
        ...(prepared.reportReason
          ? { reportReason: prepared.reportReason }
          : {}),
        // Nút lá cờ còn bấm được không: card đổi lời theo trạng thái này.
        ...(prepared.reportState
          ? { reportState: prepared.reportState }
          : {}),
        // Cùng shape với card ở trang tìm kiếm; không đẩy `context` (≈2.000 ký tự/hit)
        // xuống client vì client không dùng.
        citations: citations.map(
          ({ documentId, title, subject, score, documentStatus }) => ({
            documentId,
            title,
            subject,
            score,
            documentStatus,
          }),
        ),
      });
    } catch (error) {
      this.logger.error(
        `Chat AI thất bại cho user ${user.id}: ${String(error)}`,
      );
      sendEvent(res, 'error', {
        message: 'Trợ lý AI đang gặp sự cố. Vui lòng thử lại sau ít phút.',
      });
    } finally {
      res.end();
    }
  }

  /** GET /api/ai/messages?limit=20 — lịch sử của chính tôi, cũ → mới. */
  @Get('messages')
  findMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AiHistoryQueryDto,
  ) {
    return this.chat.history(user, query.limit ?? 20);
  }

  /** DELETE /api/ai/messages — xoá hội thoại của chính tôi. */
  @Delete('messages')
  clearMessages(@CurrentUser('id') userId: string) {
    return this.chat.clear(userId);
  }
}

/**
 * SSE thủ công thay vì `@Sse()`: `@Sse()` trả Observable nên sẽ đi qua
 * `ResponseInterceptor` (bọc mọi event thành `{success, data}`) — không hợp với
 * định dạng SSE và làm hỏng stream.
 */
function startSse(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // nginx không được buffer: nếu buffer, người dùng chỉ thấy câu trả lời khi stream xong.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

function sendEvent(res: Response, type: string, payload: object): void {
  res.write(`data: ${JSON.stringify({ type, ...payload })}\n\n`);
}
