import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import loadConfiguration from '../../../config/configuration';
import { Role } from '../../../common/enums/role.enum';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { vietnamDayKey } from '../../../common/utils/day-key.util';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AdminOverviewService } from '../context/admin-overview.service';
import {
  adminReportIntent,
  latestReportIntent,
  chatText,
  mentionsDocument,
  normalizeText,
  problemIntent,
  softComplaintIntent,
  reportIntent,
  reportListIntent,
  reportStatsIntent,
  unaccentWords,
} from './ai-intent';
import {
  contextDocumentId,
  hasExtraRequest,
  isAffirmation,
  isBareConfirmation,
  isNegation,
  namesSomething,
  pendingConfirmation,
  REPORT_ANSWERS,
  reportReasonText,
  resolveReportDocument,
  type ReportCandidate,
} from '../chat/ai-report';
import { AiSearchService, rankingIntent } from '../search/ai-search.service';
import type {
  AiHistoryMessage,
  AiSearchHit,
  AiSubjectSummary,
  PreparedChat,
} from '../ai.types';
import { GeminiClient } from '../gemini.client';
import {
  buildChatRequest,
  HISTORY_MESSAGE_LIMIT,
  stripDataLabels,
} from './prompt';
import { audienceRules, loadAssistantRules } from './rules';
import { StudentProfileService } from '../context/student-profile.service';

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
    const ranked = intent.views || intent.rating || intent.recent;
    // Sinh viên: luồng báo lỗi do backend trả lời cố định (không qua model) để cùng một câu
    // luôn cho cùng một câu trả lời + card, và model không bịa/lộ chỉ dẫn nội bộ.
    // Hỏi số liệu báo lỗi là quyền của admin nên chỉ từ chối ngắn gọn.
    if (!isAdmin) {
      if (reportStatsIntent(question)) {
        return fixedAnswer(REPORT_ANSWERS.stats);
      }

      const flow = await this.studentReportFlow(user, question);

      if (flow) {
        return flow;
      }
    }

    // Admin hỏi về báo lỗi: card mở đúng thẻ ở trang Tài liệu bị báo lỗi.
    const adminReport = isAdmin && adminReportIntent(question);
    // Hỏi đúng một lượt báo gần nhất ("ai vừa báo lỗi") thì chỉ trả một card.
    const adminLatestReport = adminReport && latestReportIntent(question);
    const report = adminReport ? ('admin' as const) : undefined;

    const citations = adminReport
      ? await this.loadReportedDocuments(question, adminLatestReport)
      : ranked
      ? await this.search.popular({
          // Admin cần thấy cả bài đang chờ duyệt; sinh viên chỉ thấy bài đã duyệt.
          includePending: isAdmin,
          views: intent.views ? 3 : 0,
          rated: intent.rating ? 3 : 0,
          recent: intent.recent ? 3 : 0,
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
      rules: audienceRules(await loadAssistantRules(), isAdmin ? 'ADMIN' : 'USER'),
      profile: profile ?? undefined,
      admin: admin ?? undefined,
      subjects,
    });

    return { ...request, citations, report };
  }

  /** Stream text của model (prompt đã gồm `<rules>` và `<context>`). */
  async *streamAnswer(prepared: PreparedChat): AsyncGenerator<string> {
    yield* this.gemini.streamAnswer({
      contents: prepared.contents,
      systemInstruction: prepared.systemInstruction,
    });
  }

  /**
   * Luồng sinh viên báo lỗi tài liệu qua chat. Trả `null` khi câu hỏi không phải báo lỗi
   * (đi tiếp luồng hỏi đáp thường).
   *
   * Chọn tài liệu theo tên trong DB (không lấy `citations[0]` của tìm ngữ nghĩa):
   * 1. tên khớp đúng ⇒ tài liệu đó; 2. chỉ có tài liệu gần giống ⇒ gợi ý bằng chữ, không card;
   * 3. không nêu tên ⇒ tài liệu đang nói ở lượt trước; không có ⇒ hỏi lại tên, không card.
   * Card đỏ chỉ có khi tài liệu chưa báo và không phải của chính người hỏi.
   */
  private async studentReportFlow(
    user: AuthenticatedUser,
    question: string,
  ): Promise<PreparedChat | null> {
    const history = await this.loadRecentHistory(user.id);
    const pending = pendingConfirmation(history);
    // "đúng" trả lời cho câu "Có phải bạn muốn nói tới …?" của lượt ngay trước.
    const confirmed = Boolean(pending && isAffirmation(question));

    // "đúng" mà lượt ngay trước không có câu hỏi xác nhận nào: đừng để model tự suy ra đang
    // xác nhận chuyện gì từ các lượt cũ hơn.
    if (!pending && isBareConfirmation(question)) {
      return fixedAnswer(REPORT_ANSWERS.nothingToConfirm);
    }

    if (pending && isNegation(question)) {
      return fixedAnswer(REPORT_ANSWERS.denied);
    }

    const hard = problemIntent(question);
    const soft = !hard && softComplaintIntent(question);

    if (!confirmed && !hard && !soft) {
      return null;
    }

    const named = mentionsDocument(question);
    const docs: ReportCandidate[] = (
      await this.prisma.document.findMany({
        where: { OR: [{ status: 'APPROVED' }, { authorId: user.id }] },
        select: {
          id: true,
          title: true,
          status: true,
          authorId: true,
          subject: { select: { id: true, code: true, name: true } },
        },
      })
    ).map((doc) => ({
      ...doc,
      status: doc.status === 'PENDING' ? ('PENDING' as const) : ('APPROVED' as const),
    }));
    const extra = hasExtraRequest(question) ? REPORT_ANSWERS.extra : '';
    let doc: ReportCandidate | undefined;
    let reason: string | null = null;

    if (confirmed && pending) {
      doc = docs.find((entry) => entry.id === pending.documentId);
      reason = pending.reason;

      if (!doc) {
        return fixedAnswer(REPORT_ANSWERS.askName);
      }
    } else {
      const resolution = resolveReportDocument(question, docs, user.id);
      // Câu có nêu một cái tên khác ("đồ thị") thì không được lấy tài liệu của lượt trước thay vào.
      const contextId =
        namesSomething(question) || (soft && chatText(question).split(' ').length > 8)
          ? null
          : contextDocumentId(history);
      const contextDoc = contextId ? docs.find((entry) => entry.id === contextId) : undefined;

      if (resolution.kind === 'match') {
        doc = resolution.doc;
      } else if (soft) {
        // Than phiền mềm ("chưa đúng") chỉ tính khi chắc chắn nói về một tài liệu: đã nêu tên
        // (ở trên), hoặc câu ngắn nói tiếp về tài liệu của lượt trước ("hiện tại chưa đúng").
        if (!contextDoc) {
          return null;
        }

        doc = contextDoc;
      } else if (!named) {
        // Không nói tới tài liệu/tệp và không nêu tên: không phải câu báo lỗi.
        return null;
      } else if (resolution.kind === 'similar') {
        const titles = resolution.docs.map((entry) => entry.title);

        // Chỉ một tài liệu gần giống: hỏi xác nhận, và nhớ lại để "đúng" ở lượt sau báo luôn.
        return {
          ...fixedAnswer(REPORT_ANSWERS.similar(titles) + extra),
          confirmDocumentId: titles.length === 1 ? resolution.docs[0].id : undefined,
          reportReason: reportReasonText(question, titles[0]),
        };
      } else {
        doc = contextDoc;
      }
    }

    if (!doc) {
      // Có nêu một cái tên mà không tìm ra ⇒ "không tìm thấy"; không nêu tên nào ⇒ hỏi tên.
      return fixedAnswer(
        (namesSomething(question) ? REPORT_ANSWERS.notFound : REPORT_ANSWERS.askName) + extra,
      );
    }

    if (doc.authorId === user.id) {
      return fixedAnswer(REPORT_ANSWERS.own(doc.title) + extra);
    }

    const ownReport = await this.prisma.documentReport.findFirst({
      where: { documentId: doc.id, reporterId: user.id },
      select: { createdAt: true },
    });

    if (ownReport) {
      return fixedAnswer(
        REPORT_ANSWERS.reported(doc.title, displayDateTime(ownReport.createdAt)) + extra,
      );
    }

    const hit: AiSearchHit = {
      documentId: doc.id,
      title: doc.title,
      subject: doc.subject,
      score: 1,
      documentStatus: doc.status,
      snippet: '',
      context: '',
    };

    return {
      ...fixedAnswer(REPORT_ANSWERS.new(doc.title) + extra),
      citations: [hit],
      report: 'user',
      reportReason: reason ?? reportReasonText(question, doc.title),
      reportState: 'new',
    };
  }

  /**
   * Tài liệu đang bị báo lỗi, dùng làm card cho câu hỏi của admin.
   *
   * Câu hỏi có tên tài liệu ⇒ đúng một card của tài liệu đó, kể cả khi có tài liệu khác tên
   * gần giống; nêu gần đúng ⇒ một card khớp nhiều từ nhất; không nêu tên tài liệu (hoặc hỏi
   * chung "có bao nhiêu báo lỗi") ⇒ các tài liệu báo gần nhất.
   * Số liệu trong câu trả lời do khối `<admin>` cung cấp, ở đây chỉ chọn đúng card.
   */
  private async loadReportedDocuments(
    question: string,
    latest = false,
  ): Promise<AiSearchHit[]> {
    const askList = reportListIntent(question);
    // Đọc cả tài liệu chưa bị báo: câu hỏi nêu đúng một bài trong hàng chờ duyệt cần biết
    // bài đó chưa có lượt báo nào, để không trả card của tài liệu khác.
    const [documents, groups] = await Promise.all([
      this.prisma.document.findMany({
        select: {
          id: true,
          title: true,
          status: true,
          subject: { select: { id: true, code: true, name: true } },
          _count: { select: { reports: true } },
        },
      }),
      this.prisma.documentReport.groupBy({
        by: ['documentId'],
        _count: { _all: true },
        _max: { createdAt: true },
      }),
    ]);

    const reportInfo = new Map(
      groups.map((group) => [
        group.documentId,
        {
          count: group._count._all,
          latest: group._max.createdAt ?? new Date(0),
        },
      ]),
    );

    const words = unaccentWords(question);
    const asked = normalizeText(question);
    const scored = documents.map((document) => {
      const title = normalizeText(document.title);
      const titleWords = title.split(' ');
      // So theo đầu từ: "ww" khớp tiêu đề "wwwwwwwww", nhưng "ai" không khớp "tai".
      const matches = words.filter((word) =>
        titleWords.some((part) => part.startsWith(word)),
      ).length;
      const info = reportInfo.get(document.id);

      return {
        document,
        matches,
        // Tên đầy đủ của tài liệu nằm trong câu hỏi ⇒ đúng tài liệu người hỏi nêu. Tiêu đề
        // quá ngắn thì bỏ, vì "Toán" nằm trong gần như mọi câu.
        exact: title.length >= 8 && asked.includes(title),
        count: info?.count ?? document._count.reports,
        latest: info?.latest ?? null,
      };
    });

    const hit = (entry: (typeof scored)[number]): AiSearchHit => {
      const stats = `${entry.count} lượt báo lỗi.`;

      return {
        documentId: entry.document.id,
        title: entry.document.title,
        subject: entry.document.subject,
        score: 1,
        documentStatus:
          entry.document.status === 'PENDING' ? 'PENDING' : 'APPROVED',
        snippet: stats,
        context: stats,
      };
    };

    // Nêu tên một tài liệu: chỉ trả card khi chính tài liệu đó đang bị báo lỗi. Bài chưa có
    // lượt báo nào (ví dụ bài đang chợ duyệt) thì câu trả lời là "chưa bị báo lỗi" và
    // không kèm card nào.
    const named = scored
      .filter(
        (entry) =>
          entry.exact ||
          (words.length > 0 && entry.matches / words.length >= 0.5),
      )
      .sort(
        (left, right) =>
          Number(right.exact) - Number(left.exact) ||
          right.matches - left.matches ||
          right.count - left.count,
      );

    if (named.length > 0) {
      return named[0].count > 0 ? [hit(named[0])] : [];
    }

    // Không nêu tên bài nào: chỉ trả card khi hỏi đúng lượt báo gần nhất, hoặc hỏi danh
    // sách tài liệu bị báo. Câu như "báo lỗi bài này giúp tôi" không nêu tên bài nên không
    // có card nào — bot phải hỏi lại tên trước.
    const reported = scored
      .filter((entry) => entry.count > 0)
      .sort(
        (left, right) =>
          (right.latest?.getTime() ?? 0) - (left.latest?.getTime() ?? 0),
      );

    if (latest) {
      return reported.slice(0, 1).map(hit);
    }

    return askList ? reported.slice(0, 3).map(hit) : [];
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
    meta: {
      intent?: 'report' | 'admin-report' | 'report-confirm';
      reportReason?: string | null;
    } = {},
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
        // Card của tin này dẫn tới đâu: lưu lại để lịch sử không phải đoán lại từ câu hỏi.
        ...(meta.intent ? { intent: meta.intent } : {}),
        ...(meta.reportReason ? { reportReason: meta.reportReason } : {}),
      },
      select: { id: true },
    });

    return { assistantMessageId: assistant.id };
  }

  /** Lịch sử của chính user, cũ → mới, kèm metadata tài liệu đã trích dẫn. */
  async history(
    user: AuthenticatedUser,
    limit: number,
  ): Promise<AiHistoryMessage[]> {
    const take = Math.min(
      HISTORY_MAX_LIMIT,
      Math.max(1, Math.floor(Number(limit) || 20)),
    );

    const rows = await this.prisma.chatMessage.findMany({
      where: { userId: user.id, clearedAt: null },
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true,
        role: true,
        content: true,
        documentIds: true,
        intent: true,
        reportReason: true,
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

    // Card của tin assistant dẫn tới đâu: backend nhận diện từ câu hỏi ngay trước, bằng đúng
    // các hàm dùng cho câu trả lời thật (`ai-intent.ts`). Frontend chỉ đọc lại kết quả.
    const isAdminUser = user.role === Role.ADMIN;
    let lastQuestion = '';
    const cards = messages.map((message): CardMeta => {
      const role = message.role === 'assistant' ? 'assistant' : 'user';

      if (role === 'user') {
        lastQuestion = message.content;
      }

      if (role === 'user') {
        return {};
      }

      // Tin mới đã lưu sẵn card dẫn tới đâu. Tin cũ (chưa có cột này) mới đoán lại từ câu hỏi,
      // và chỉ khi tin có tài liệu gắn kèm để dựng card.
      if (message.intent === 'report' || message.intent === 'admin-report') {
        return {
          intent: message.intent,
          reportLatest:
            message.intent === 'admin-report' && latestReportIntent(lastQuestion),
          ...(message.reportReason ? { reportReason: message.reportReason } : {}),
        };
      }

      if (message.intent === 'report-confirm') {
        return {};
      }

      return !message.intent && (isAdminUser || message.documentIds.length > 0)
        ? historyReportCard(lastQuestion, isAdminUser)
        : {};
    });
    // Lời nhắc trên card phụ thuộc nút lá cờ còn bấm được không, nên đọc trạng thái luôn.
    const states = await this.reportStates(
      user,
      messages.map((message, index) =>
        cards[index].intent === 'report'
          ? { id: message.id, documentId: message.documentIds[0] ?? null }
          : null,
      ),
    );

    return messages.map((message, index) => ({
      ...cards[index],
      ...(states.has(message.id) ? { reportState: states.get(message.id) } : {}),
      id: message.id,
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: message.content,
      documentIds: message.documentIds,
      createdAt: message.createdAt,
      documents: (messages[index].intent === 'report-confirm' ? [] : message.documentIds)
        .map((id) => byId.get(id))
        .filter((document): document is NonNullable<typeof document> =>
          Boolean(document),
        ),
    }));
  }

  /**
   * Trạng thái nút lá cờ cho card báo lỗi trong lịch sử.
   *
   * Một truy vấn cho tài liệu và một cho lượt báo của chính người xem; chỉ chạy khi có card
   * báo lỗi trong trang lịch sử đang tải.
   */
  private async reportStates(
    user: AuthenticatedUser,
    entries: ({ id: string; documentId: string | null } | null)[],
  ): Promise<Map<string, 'new' | 'reported' | 'own'>> {
    const states = new Map<string, 'new' | 'reported' | 'own'>();
    const wanted = entries.filter(
      (entry): entry is { id: string; documentId: string } =>
        Boolean(entry?.documentId),
    );
    const documentIds = [...new Set(wanted.map((entry) => entry.documentId))];

    if (documentIds.length === 0) {
      return states;
    }

    const [documents, reports] = await Promise.all([
      this.prisma.document.findMany({
        where: { id: { in: documentIds } },
        select: { id: true, authorId: true },
      }),
      this.prisma.documentReport.findMany({
        where: { reporterId: user.id, documentId: { in: documentIds } },
        select: { documentId: true },
      }),
    ]);
    const ownIds = new Set(
      documents
        .filter((document) => document.authorId === user.id)
        .map((document) => document.id),
    );
    const reportedIds = new Set(reports.map((report) => report.documentId));

    for (const entry of wanted) {
      states.set(
        entry.id,
        ownIds.has(entry.documentId)
          ? 'own'
          : reportedIds.has(entry.documentId)
            ? 'reported'
            : 'new',
      );
    }

    return states;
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
  ): Promise<
    {
      role: 'user' | 'assistant';
      content: string;
      documentIds: string[];
      intent: string | null;
      reportReason: string | null;
    }[]
  > {
    const rows = await this.prisma.chatMessage.findMany({
      where: { userId, clearedAt: null },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_MESSAGE_LIMIT,
      select: {
        role: true,
        content: true,
        documentIds: true,
        intent: true,
        reportReason: true,
      },
    });

    return rows.reverse().map((row) => ({
      role: row.role === 'assistant' ? 'assistant' : 'user',
      content: row.content,
      documentIds: row.documentIds ?? [],
      intent: row.intent ?? null,
      reportReason: row.reportReason ?? null,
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

/** Phần metadata card của một tin trong lịch sử. */
type CardMeta = Pick<AiHistoryMessage, 'intent' | 'reportLatest' | 'reportReason'>;

/**
 * Card của một lượt trả lời trong lịch sử: dẫn sang trang thư viện hay trang Tài liệu bị báo lỗi.
 *
 * Dùng đúng các hàm trong `ai-intent.ts` như câu trả lời thật, nên chỉ có một nguồn logic:
 * sửa `ai-intent.ts` là cả câu trả lời mới lẫn lịch sử đều theo.
 */
export function historyReportCard(
  question: string,
  isAdmin: boolean,
): CardMeta {
  if (isAdmin) {
    return adminReportIntent(question)
      ? { intent: 'admin-report', reportLatest: latestReportIntent(question) }
      : {};
  }

  // Sinh viên: câu hỏi số liệu báo lỗi bị chặn nên không có card.
  return !reportStatsIntent(question) && reportIntent(question)
    ? { intent: 'report', reportLatest: false }
    : {};
}

export { reportReasonText } from './ai-report';

/** Câu trả lời do backend viết sẵn: không gọi model, không có card. */
function fixedAnswer(answer: string): PreparedChat {
  return { systemInstruction: '', contents: [], citations: [], fixedAnswer: answer };
}

/** "12/12/2026 09:05" theo giờ Việt Nam — mốc cho câu "bạn đã báo lúc …". */
function displayDateTime(date: Date): string {
  const [year, month, day] = vietnamDayKey(date).split('-');
  const time = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

  return `${day}/${month}/${year} ${time}`;
}

/** 00:00 giờ Việt Nam của ngày hiện tại, đổi về Date UTC để so với `createdAt`. */
function startOfVietnamDay(now: Date = new Date()): Date {
  const [year, month, day] = vietnamDayKey(now).split('-').map(Number);
  const vietnamOffsetMs = 7 * 60 * 60 * 1000;

  return new Date(Date.UTC(year, month - 1, day) - vietnamOffsetMs);
}