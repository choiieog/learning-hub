import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import loadConfiguration from '../../config/configuration';
import { Role } from '../../common/enums/role.enum';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { vietnamDayKey } from '../../common/utils/day-key.util';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AdminOverviewService } from './admin-overview.service';
import { AiSearchService, rankingIntent } from './ai-search.service';
import type {
  AiHistoryMessage,
  AiSearchHit,
  AiSubjectSummary,
  PreparedChat,
} from './ai.types';
import { GeminiClient } from './gemini.client';
import {
  buildChatRequest,
  HISTORY_MESSAGE_LIMIT,
  stripDataLabels,
} from './prompt';
import { loadAssistantRules } from './rules';
import { StudentProfileService } from './student-profile.service';

/**
 * Chat với trợ lý AI (RAG).
 *
 * Luồng một câu hỏi:
 * 1. kiểm tra cấu hình + hạn mức ngày (đếm `ChatMessage` role=user trong ngày VN);
 * 2. truy hồi top-k tài liệu (chỉ APPROVED với sinh viên);
 * 3. dựng prompt (quy tắc trong `rules/assistant-rules.md` + `<context>` + dữ liệu vai trò) rồi
 *    stream câu trả lời; sinh viên nhận `<profile>`, admin nhận `<admin>`;
 * 4. lưu cả câu hỏi và câu trả lời vào lịch sử của user.
 *
 * Tách `prepare` (có thể ném 429/503 trước khi mở SSE) khỏi `streamAnswer` để
 * controller kịp trả lỗi bằng JSON chuẩn thay vì một stream rỗng.
 */

/** Trần số tin trả về cho một lần tải lịch sử. */
const HISTORY_MAX_LIMIT = 50;

@Injectable()
export class AiChatService {
  private readonly config = loadConfiguration().ai;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gemini: GeminiClient,
    private readonly search: AiSearchService,
    private readonly studentProfile: StudentProfileService,
    private readonly adminOverview: AdminOverviewService,
  ) {}

  /** Kiểm tra quyền dùng + hạn mức, truy hồi tài liệu và dựng prompt. */
  async prepare(
    user: AuthenticatedUser,
    question: string,
  ): Promise<PreparedChat> {
    if (!this.gemini.enabled) {
      throw new ServiceUnavailableException(
        'Trợ lý AI chưa được cấu hình. Vui lòng báo admin bật GEMINI_API_KEY.',
      );
    }

    const isAdmin = user.role === Role.ADMIN;

    await this.assertWithinDailyLimit(user, isAdmin);

    // "Tài liệu nhiều lượt xem/đánh giá cao" không trả lời được bằng tìm theo ngữ nghĩa
    // (nội dung tệp không chứa số lượt xem), nên đọc thẳng số liệu xếp hạng trong DB.
    const intent = rankingIntent(question);
    const ranked = intent.views || intent.rating;

    const citations = ranked
      ? await this.search.popular({
          // Admin cần thấy cả bài đang chờ duyệt; sinh viên chỉ thấy bài đã duyệt.
          includePending: isAdmin,
          views: intent.views ? 3 : 0,
          rated: intent.rating ? 3 : 0,
        })
      : await this.search.search(question, {
          limit: this.config.topK,
          // Admin cần hỏi cả tài liệu đang chờ duyệt; sinh viên chỉ thấy bài đã duyệt.
          includePending: isAdmin,
          // Dưới ngưỡng = câu hỏi lạc đề: bỏ chunk khỏi context; model vẫn trả lời theo <rules>.
          minScore: this.config.minScore,
        });

    // Không có tài liệu khớp vẫn gọi model: câu hỏi kiểu "làm sao đăng tài liệu" phải được trả
    // lời theo `<rules>`. Model được dặn nói "chưa tìm thấy" khi cả rules lẫn context đều trống.
    const history = await this.loadRecentHistory(user.id);

    // Chỉ sinh viên nhận `<profile>`: dữ liệu đọc theo đúng id người đang hỏi, không có
    // đường nào để bot thấy dữ liệu riêng của sinh viên khác.
    const profile = isAdmin ? null : await this.studentProfile.load(user.id);
    // Admin nhận `<admin>`: số liệu tổng hợp toàn hệ thống (đếm bài, hàng chờ duyệt, hoạt
    // động từng sinh viên). Cả hai khối đều đi vào lượt người dùng như dữ liệu.
    const admin = isAdmin ? await this.adminOverview.load() : null;
    // Tên/mã môn không nằm trong nội dung tệp, nên câu hỏi "có những môn nào" cần danh sách này.
    const subjects = await this.loadSubjects(isAdmin);
    const request = buildChatRequest({
      question,
      hits: citations,
      history,
      audience: isAdmin ? 'ADMIN' : 'USER',
      rules: await loadAssistantRules(),
      profile: profile ?? undefined,
      admin: admin ?? undefined,
      subjects,
    });

    return { ...request, citations };
  }

  /** Stream text của model (prompt đã gồm `<rules>` và `<context>`). */
  async *streamAnswer(prepared: PreparedChat): AsyncGenerator<string> {
    yield* this.gemini.streamAnswer({
      contents: prepared.contents,
      systemInstruction: prepared.systemInstruction,
    });
  }

  /**
   * Danh sách môn kèm số tài liệu: sinh viên đếm bài đã duyệt, admin đếm cả bài chờ duyệt.
   * Lỗi đọc DB không được làm hỏng câu trả lời — thiếu khối <subjects> thì model trả lời như cũ.
   */
  private async loadSubjects(isAdmin: boolean): Promise<AiSubjectSummary[]> {
    const rows = await this.prisma.subject.findMany({
      orderBy: { code: 'asc' },
      select: {
        code: true,
        name: true,
        _count: {
          select: {
            documents: isAdmin ? true : { where: { status: 'APPROVED' } },
          },
        },
      },
    });

    return rows.map((row) => ({
      code: row.code,
      name: row.name,
      documentCount: row._count.documents,
    }));
  }

  /** Lưu câu hỏi + câu trả lời; trả id của tin assistant để frontend gắn vào UI. */
  async saveExchange(
    userId: string,
    question: string,
    answer: string,
    documentIds: string[],
  ): Promise<{ assistantMessageId: string }> {
    // Chỉ câu trả lời gắn trích dẫn: nếu gắn cả câu hỏi, history sẽ vẽ card tài liệu
    // dưới bubble của người dùng như thể họ tự trích dẫn.
    await this.prisma.chatMessage.create({
      data: { userId, role: 'user', content: question, documentIds: [] },
    });

    // Lưu bản sạch: nhãn `[profile]`/`[admin]` và thẻ dữ liệu model đôi khi chèn vào không có
    // nghĩa với người đọc và không phải trích dẫn tài liệu.
    const assistant = await this.prisma.chatMessage.create({
      data: {
        userId,
        role: 'assistant',
        content: stripDataLabels(answer),
        documentIds,
      },
      select: { id: true },
    });

    return { assistantMessageId: assistant.id };
  }

  /** Lịch sử của chính user, cũ → mới, kèm metadata tài liệu đã trích dẫn. */
  async history(userId: string, limit: number): Promise<AiHistoryMessage[]> {
    const take = Math.min(
      HISTORY_MAX_LIMIT,
      Math.max(1, Math.floor(Number(limit) || 20)),
    );

    const rows = await this.prisma.chatMessage.findMany({
      where: { userId, clearedAt: null },
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true,
        role: true,
        content: true,
        documentIds: true,
        createdAt: true,
      },
    });

    const messages = rows.reverse();
    const documentIds = [
      ...new Set(messages.flatMap((message) => message.documentIds)),
    ];

    const documents =
      documentIds.length > 0
        ? await this.prisma.document.findMany({
            where: { id: { in: documentIds } },
            select: {
              id: true,
              title: true,
              ratingAvg: true,
              status: true,
              subject: { select: { name: true } },
            },
          })
        : [];

    const byId = new Map(
      documents.map((document) => [
        document.id,
        {
          id: document.id,
          title: document.title,
          subjectName: document.subject.name,
          ratingAvg: document.ratingAvg,
          status:
            document.status === 'PENDING'
              ? ('PENDING' as const)
              : ('APPROVED' as const),
        },
      ]),
    );

    return messages.map((message) => ({
      id: message.id,
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: message.content,
      documentIds: message.documentIds,
      createdAt: message.createdAt,
      documents: message.documentIds
        .map((id) => byId.get(id))
        .filter((document): document is NonNullable<typeof document> =>
          Boolean(document),
        ),
    }));
  }

  /**
   * Xoá toàn bộ hội thoại của user (không đụng tài liệu).
   *
   * Chỉ đánh dấu `clearedAt` thay vì xoá hẳn: hạn mức ngày đếm trên chính các tin đã lưu,
   * nên xoá hẳn sẽ trả lại 20 lượt hỏi — hiểu nhầm là hạn mức được làm mới. Tin đã đánh dấu
   * không còn hiện trong lịch sử và không được gửi làm mạch hội thoại cho model.
   */
  async clear(userId: string): Promise<{ deleted: number }> {
    const { count } = await this.prisma.chatMessage.updateMany({
      where: { userId, clearedAt: null },
      data: { clearedAt: new Date() },
    });

    return { deleted: count };
  }

  /** Vài lượt gần nhất, cũ → mới để model hiểu mạch hội thoại. */
  private async loadRecentHistory(
    userId: string,
  ): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { userId, clearedAt: null },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_MESSAGE_LIMIT,
      select: { role: true, content: true },
    });

    return rows.reverse().map((row) => ({
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: row.content,
    }));
  }

  /**
   * Hạn mức ngày đếm từ chính dữ liệu đã lưu (không cần Redis/bộ đếm riêng):
   * một tin role=user = một lượt hỏi, kể cả tin đã bị xoá hội thoại (`clearedAt` khác null).
   * Qua 00:00 giờ Việt Nam là reset.
   *
   * Admin mặc định không giới hạn (`AI_ADMIN_DAILY_LIMIT=0`), vẫn qua rate limit theo IP.
   */
  private async assertWithinDailyLimit(
    user: AuthenticatedUser,
    isAdmin: boolean,
  ): Promise<void> {
    const limit = isAdmin
      ? this.config.adminDailyMessageLimit
      : this.config.dailyMessageLimit;

    if (limit <= 0) {
      return;
    }

    const used = await this.prisma.chatMessage.count({
      where: {
        userId: user.id,
        role: 'user',
        createdAt: { gte: startOfVietnamDay() },
      },
    });

    if (used >= limit) {
      throw new HttpException(
        {
          message:
            `Bạn đã dùng hết ${limit} lượt hỏi trợ lý AI hôm nay. ` +
            'Hạn mức làm mới lúc 00:00 (giờ Việt Nam).',
          code: 'AI_DAILY_LIMIT',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}

/**
 * Lọc còn đúng những tài liệu mà câu trả lời đã dẫn `[n]`.
 *
 * Card "Tài liệu liên quan" là thứ người dùng thấy, nên nó phải phản ánh câu trả lời thực tế:
 * model được dặn dẫn `[n]` cho mọi thông tin lấy từ tài liệu, câu chào hỏi hay câu ngoài chủ đề
 * không dẫn gì thì không có card. Cách này không phụ thuộc ngưỡng cosine ("hi" vẫn ~0,6 với
 * mọi tài liệu) và không cần từ điển từ dừng, nên câu hỏi diễn đạt khác từ ngữ vẫn giữ được
 * context mà nó thực sự dùng.
 */
export function citedHits(answer: string, citations: AiSearchHit[]): AiSearchHit[] {
  const used = new Set<number>();

  for (const match of answer.matchAll(/\[(\d+)\]/g)) {
    const index = Number(match[1]) - 1;

    if (index >= 0 && index < citations.length) {
      used.add(index);
    }
  }

  return citations.filter((_, index) => used.has(index));
}

/** 00:00 giờ Việt Nam của ngày hiện tại, đổi về Date UTC để so với `createdAt`. */
function startOfVietnamDay(now: Date = new Date()): Date {
  const [year, month, day] = vietnamDayKey(now).split('-').map(Number);
  const vietnamOffsetMs = 7 * 60 * 60 * 1000;

  return new Date(Date.UTC(year, month - 1, day) - vietnamOffsetMs);
}
