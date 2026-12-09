import { jest } from '@jest/globals';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { Role } from '../../common/enums/role.enum';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { AiChatService, citedHits } from './ai-chat.service';
import type { AiSearchService } from './ai-search.service';
import type { GeminiClient } from './gemini.client';
import type { AdminOverviewService } from './admin-overview.service';
import type { AiAdminOverview, AiSearchHit, AiStudentProfile } from './ai.types';
import type { StudentProfileService } from './student-profile.service';

const studentProfile: AiStudentProfile = {
  fullName: 'Nguyễn Văn A',
  level: 3,
  exp: 420,
  levelExp: 120,
  levelStep: 300,
  remaining: 180,
  warningCount: 1,
  accountLocked: false,
  warnings: [{ reason: 'Đăng tài liệu sai môn', at: '12/11/2026' }],
  rank: 7,
  totalStudents: 58,
  topStudents: [{ rank: 1, fullName: 'Trần B', exp: 1250 }],
  documents: { total: 2, approved: 1, pending: 1, recent: [] },
  notifications: { unread: 3, recent: [] },
};

const adminOverview: AiAdminOverview = {
  generatedAt: '04/12/2026 09:00',
  students: { total: 12, warned: 1, banned: 0 },
  documents: { total: 8, approved: 6, pending: 2 },
  submissions: {
    today: 1,
    last7Days: 3,
    last14Days: 3,
    last30Days: 4,
    thisMonth: 2,
    thisMonthFrom: '01/12',
    byDay: [{ at: '04/12/2026', count: 1 }],
  },
  pending: {
    total: 2,
    items: [
      {
        title: 'Đề cương Giải tích 2',
        author: 'Nguyễn Văn A',
        email: 'a@example.test',
        subject: 'Giải tích 2 (INT2204)',
        at: '03/12/2026',
        description: 'Đề cương ôn tập',
        files: 'de.pdf (PDF, 120 KB)',
        excerpt: 'Chương 1: Đạo hàm riêng',
      },
    ],
  },
  studentsList: [
    {
      fullName: 'Nguyễn Văn A',
      email: 'a@example.test',
      status: 'hoạt động',
      total: 3,
      approved: 2,
      pending: 1,
      warningCount: 0,
      exp: 120,
      submitted: { today: 0, last7Days: 2, last14Days: 2, last30Days: 3, thisMonth: 2 },
      days: [{ at: '03/12/2026', count: 2 }],
      daysHidden: 0,
      recent: [{ title: 'Đề cương Giải tích 2', status: 'PENDING', at: '03/12/2026' }],
    },
  ],
  studentsListMore: 11,
};

const student: AuthenticatedUser = {
  id: 'user-1',
  email: 'student@example.test',
  role: Role.USER,
};

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@example.test',
  role: Role.ADMIN,
};

function createDeps(options: { enabled?: boolean; hitCount?: number } = {}) {
  // Mocks giữ type thật của hàm (không cast về `never`) để `mockResolvedValue` nhận đúng kiểu.
  const prisma = {
    chatMessage: {
      count: jest.fn<() => Promise<number>>().mockResolvedValue(options.hitCount ?? 0),
      create: jest
        .fn<() => Promise<{ id: string }>>()
        .mockResolvedValue({ id: 'assistant-1' }),
      findMany: jest
        .fn<() => Promise<Record<string, unknown>[]>>()
        .mockResolvedValue([]),
      updateMany: jest
        .fn<() => Promise<{ count: number }>>()
        .mockResolvedValue({ count: 2 }),
    },
    document: {
      findMany: jest
        .fn<() => Promise<Record<string, unknown>[]>>()
        .mockResolvedValue([]),
    },
    subject: {
      findMany: jest.fn<() => Promise<Record<string, unknown>[]>>().mockResolvedValue([
        { code: 'INT2204', name: 'Lập trình hướng đối tượng', _count: { documents: 3 } },
      ]),
    },
  };

  const gemini = {
    enabled: options.enabled ?? true,
    streamAnswer: jest.fn(async function* () {
      yield 'Chào ';
      yield 'bạn';
    }),
  };

  const search = {
    search: jest.fn<() => Promise<AiSearchHit[]>>().mockResolvedValue([
      {
        documentId: 'doc-1',
        title: 'Đề cương Giải tích 2',
        subject: { id: 's1', code: 'INT2204', name: 'Giải tích 2' },
        score: 0.9,
        documentStatus: 'APPROVED',
        snippet: 'Đạo hàm riêng',
        context: 'Đạo hàm riêng, vi phân toàn phần, tích phân bội.',
      },
    ]),
    popular: jest.fn<() => Promise<AiSearchHit[]>>().mockResolvedValue([
      {
        documentId: 'doc-hot',
        title: 'Đề cương hot',
        subject: { id: 's1', code: 'INT2204', name: 'Giải tích 2' },
        score: 0,
        documentStatus: 'APPROVED',
        snippet: 'Số liệu: 120 lượt xem, điểm 4.8/5 từ 12 lượt đánh giá.',
        context: 'Số liệu thống kê của tài liệu này: 120 lượt xem.',
      },
    ]),
  };

  const profile = {
    load: jest
      .fn<(userId: string) => Promise<AiStudentProfile | null>>()
      .mockResolvedValue(studentProfile),
  };

  const overview = {
    load: jest
      .fn<() => Promise<AiAdminOverview>>()
      .mockResolvedValue(adminOverview),
  };

  return {
    prisma,
    gemini,
    search,
    profile,
    overview,
    service: new AiChatService(
      prisma as unknown as PrismaService,
      gemini as unknown as GeminiClient,
      search as unknown as AiSearchService,
      profile as unknown as StudentProfileService,
      overview as unknown as AdminOverviewService,
    ),
  };
}

describe('AiChatService', () => {
  it('trả 503 khi chưa cấu hình GEMINI_API_KEY', async () => {
    const { service } = createDeps({ enabled: false });

    await expect(service.prepare(student, 'đạo hàm riêng là gì')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('trả 429 khi đã dùng hết hạn mức trong ngày', async () => {
    const { service } = createDeps({ hitCount: 999 });

    const error = await service
      .prepare(student, 'đạo hàm riêng là gì')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'AI_DAILY_LIMIT',
    });
  });

  it('admin không bị chặn hạn mức ngày và tìm cả tài liệu PENDING', async () => {
    const { service, prisma, search } = createDeps({ hitCount: 999 });

    const prepared = await service.prepare(admin, 'tóm tắt bài đang chờ duyệt');

    expect(prisma.chatMessage.count).not.toHaveBeenCalled();
    expect(search.search).toHaveBeenCalledWith(
      'tóm tắt bài đang chờ duyệt',
      expect.objectContaining({ includePending: true, minScore: expect.any(Number) }),
    );
    expect(prepared.systemInstruction).toContain('trợ lý kiểm duyệt');
  });

  it('sinh viên chỉ tìm tài liệu đã duyệt và áp ngưỡng điểm', async () => {
    const { service, search } = createDeps();

    await service.prepare(student, 'đạo hàm riêng là gì');

    expect(search.search).toHaveBeenCalledWith(
      'đạo hàm riêng là gì',
      expect.objectContaining({ includePending: false, minScore: expect.any(Number) }),
    );
  });

  it('chỉ đọc dữ liệu cá nhân của chính sinh viên đang hỏi', async () => {
    const { service, profile } = createDeps();

    const prepared = await service.prepare(student, 'mình xếp thứ mấy?');

    expect(profile.load).toHaveBeenCalledWith('user-1');
    expect(prepared.contents.at(-1)?.parts[0].text).toContain('<profile>');
    expect(prepared.contents.at(-1)?.parts[0].text).toContain('hạng 7/58 sinh viên');
  });

  it('admin không có <profile> trong prompt (chỉ prompt kiểm duyệt)', async () => {
    const { service, profile } = createDeps();

    const prepared = await service.prepare(admin, 'bài này thiếu gì?');

    expect(profile.load).not.toHaveBeenCalled();
    expect(prepared.contents.at(-1)?.parts[0].text).not.toContain('<profile>');
  });

  it('admin nhận <admin> với số bài, hàng chờ duyệt và danh sách sinh viên', async () => {
    const { service, overview } = createDeps();

    const prepared = await service.prepare(admin, '2 ngày qua sinh viên A đăng mấy bài?');
    const turn = prepared.contents.at(-1)?.parts[0].text ?? '';

    expect(overview.load).toHaveBeenCalledTimes(1);
    expect(turn).toContain('<admin>');
    expect(turn).toContain('hôm nay 1; 7 ngày 3; 14 ngày 3; 30 ngày 4; tháng này (từ 01/12) 2');
    expect(turn).toContain('Hàng chờ duyệt: 2 bài');
    expect(turn).toContain('Nguyễn Văn A');
    expect(turn).toContain('03/12/2026×2');
    expect(turn).toContain('còn 11 sinh viên chưa liệt kê');
  });

  it('sinh viên không nhận <admin> và không đọc số liệu hệ thống', async () => {
    const { service, overview } = createDeps();

    const prepared = await service.prepare(student, 'mình xếp thứ mấy?');

    expect(overview.load).not.toHaveBeenCalled();
    expect(prepared.contents.at(-1)?.parts[0].text).not.toContain('<admin>');
  });

  it('không có tài liệu vẫn gửi quy tắc và gọi model để trả lời theo kịch bản', async () => {
    const { service, search, gemini } = createDeps();
    search.search.mockResolvedValueOnce([]);

    const prepared = await service.prepare(student, 'làm sao để đăng tài liệu?');

    // Không có tài liệu: context rỗng nhưng `<rules>` vẫn được gửi kèm.
    expect(prepared.citations).toEqual([]);
    expect(prepared.systemInstruction).toContain('<rules>');
    expect(prepared.systemInstruction).toContain('Quy tắc và kịch bản');
    expect(prepared.contents.at(-1)?.parts[0].text).toContain(
      'Không tìm thấy đoạn tài liệu nào khớp câu hỏi này.',
    );

    const chunks: string[] = [];
    for await (const text of service.streamAnswer(prepared)) {
      chunks.push(text);
    }

    expect(chunks.join('')).toBe('Chào bạn');
    expect(gemini.streamAnswer).toHaveBeenCalledTimes(1);
  });

  it('dựng prompt từ tài liệu tìm được và stream câu trả lời', async () => {
    const { service } = createDeps();

    const prepared = await service.prepare(student, 'đạo hàm riêng là gì');
    const chunks: string[] = [];
    for await (const text of service.streamAnswer(prepared)) {
      chunks.push(text);
    }

    expect(prepared.citations).toHaveLength(1);
    // Nhãn tài liệu có số thứ tự để model trích dẫn, không kèm link/ID.
    expect(prepared.contents.at(-1)?.parts[0].text).toContain('[1] Đề cương Giải tích 2');
    expect(prepared.contents.at(-1)?.parts[0].text).not.toContain('/documents/');
    expect(chunks.join('')).toBe('Chào bạn');
  });

  it('lưu câu hỏi và câu trả lời kèm tài liệu đã trích dẫn', async () => {
    const { service, prisma } = createDeps();

    const result = await service.saveExchange('user-1', 'câu hỏi', 'câu trả lời', [
      'doc-1',
    ]);

    expect(result.assistantMessageId).toBe('assistant-1');
    expect(prisma.chatMessage.create).toHaveBeenCalledTimes(2);
    // Trích dẫn chỉ gắn vào câu trả lời; bubble của người hỏi không có card tài liệu.
    expect(prisma.chatMessage.create).toHaveBeenNthCalledWith(1, {
      data: {
        userId: 'user-1',
        role: 'user',
        content: 'câu hỏi',
        documentIds: [],
      },
    });
    expect(prisma.chatMessage.create).toHaveBeenNthCalledWith(2, {
      data: {
        userId: 'user-1',
        role: 'assistant',
        content: 'câu trả lời',
        documentIds: ['doc-1'],
      },
      select: { id: true },
    });
  });

  it('lịch sử gắn metadata tài liệu và giữ thứ tự cũ → mới', async () => {
    const { service, prisma } = createDeps();
    prisma.chatMessage.findMany.mockResolvedValue([
      {
        id: 'm2',
        role: 'assistant',
        content: 'trả lời',
        documentIds: ['doc-1'],
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        id: 'm1',
        role: 'user',
        content: 'hỏi',
        documentIds: [],
        createdAt: new Date('2026-12-01T09:59:00Z'),
      },
    ]);
    prisma.document.findMany.mockResolvedValue([
      {
        id: 'doc-1',
        title: 'Đề cương',
        ratingAvg: 4.2,
        status: 'APPROVED',
        subject: { name: 'Giải tích 2' },
      },
    ]);

    const history = await service.history('user-1', 20);

    expect(history.map((message) => message.id)).toEqual(['m1', 'm2']);
    expect(history[1].documents).toEqual([
      {
        id: 'doc-1',
        title: 'Đề cương',
        subjectName: 'Giải tích 2',
        ratingAvg: 4.2,
        status: 'APPROVED',
      },
    ]);
    expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', clearedAt: null }, take: 20 }),
    );
  });

  it('đưa danh sách môn vào prompt để trả lời "có những môn nào"', async () => {
    const { service, prisma } = createDeps();

    const prepared = await service.prepare(student, 'hiện tại có những môn học nào?');

    expect(prisma.subject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { code: 'asc' } }),
    );
    const lastTurn = prepared.contents[prepared.contents.length - 1].parts[0].text;

    expect(lastTurn).toContain('<subjects>');
    expect(lastTurn).toContain('INT2204 — Lập trình hướng đối tượng (3 tài liệu)');
  });

  it('hỏi xếp hạng mà chưa có số liệu thì không lấy tài liệu ngẫu nhiên thay vào', async () => {
    const { service, search } = createDeps();
    search.popular.mockResolvedValueOnce([]);

    const prepared = await service.prepare(student, 'tài liệu nào nhiều lượt xem nhất?');

    expect(prepared.citations).toEqual([]);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('đánh giá một tài liệu cụ thể không kích hoạt bảng xếp hạng', async () => {
    const { service, search } = createDeps();

    await service.prepare(student, 'đánh giá tài liệu này thế nào?');

    expect(search.popular).not.toHaveBeenCalled();
    expect(search.search).toHaveBeenCalled();
  });

  it('hỏi tài liệu nhiều lượt xem thì lấy bảng xếp hạng, không tìm theo ngữ nghĩa', async () => {
    const { service, prisma, search } = createDeps();

    const prepared = await service.prepare(student, 'tài liệu nào nhiều lượt xem nhất?');

    expect(search.popular).toHaveBeenCalledWith({ includePending: false, views: 3, rated: 0 });
    expect(search.search).not.toHaveBeenCalled();
    expect(prepared.citations[0].documentId).toBe('doc-hot');
    expect(prisma.chatMessage.count).toHaveBeenCalled();
  });

  it('hỏi đánh giá cao trả cả tài liệu xếp theo lượt xem lẫn điểm đánh giá', async () => {
    const { service, search } = createDeps();

    await service.prepare(admin, 'tài liệu đánh giá cao và nhiều lượt xem');

    expect(search.popular).toHaveBeenCalledWith({ includePending: true, views: 3, rated: 3 });
  });

  it('xoá hội thoại chỉ đánh dấu clearedAt, không xoá tin đã tính hạn mức', async () => {
    const { service, prisma } = createDeps();

    const result = await service.clear('user-1');

    expect(result).toEqual({ deleted: 2 });
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', clearedAt: null },
      data: { clearedAt: expect.any(Date) },
    });
  });
});

describe('citedHits', () => {
  const hits: AiSearchHit[] = ['doc-1', 'doc-2', 'doc-3'].map((documentId) => ({
    documentId,
    title: documentId,
    subject: { id: 's1', code: 'INT2204', name: 'Giải tích 2' },
    score: 0.9,
    documentStatus: 'APPROVED',
    snippet: '',
    context: '',
  }));

  it('chỉ giữ tài liệu được dẫn, đúng thứ tự và bỏ số trùng', () => {
    const answer = 'Đạo hàm riêng [1], tích phân bội [3], nhắc lại [1].';

    expect(citedHits(answer, hits).map((hit) => hit.documentId)).toEqual(['doc-1', 'doc-3']);
  });

  it('câu chào hỏi hay câu ngoài chủ đề không dẫn gì thì không có card', () => {
    expect(citedHits('Chào bạn, mình cần hỗ trợ gì hôm nay?', hits)).toEqual([]);
  });

  it('bỏ số trích dẫn không tồn tại và vẫn giữ tài liệu khớp', () => {
    expect(citedHits('Xem [9] và [2]', hits).map((hit) => hit.documentId)).toEqual(['doc-2']);
  });
});
