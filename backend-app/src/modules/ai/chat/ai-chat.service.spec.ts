import { jest } from '@jest/globals';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { Role } from '../../../common/enums/role.enum';
import type { PrismaService } from '../../../infra/prisma/prisma.service';
import { AiChatService, citedHits, reportReasonText } from './ai-chat.service';
import type { AiSearchService } from '../search/ai-search.service';
import type { GeminiClient } from '../gemini.client';
import type { AdminOverviewService } from '../context/admin-overview.service';
import type { AiAdminOverview, AiSearchHit, AiStudentProfile } from '../ai.types';
import type { StudentProfileService } from '../context/student-profile.service';

const studentProfile: AiStudentProfile = {
  fullName: 'Nguyễn Văn A',
  level: 3,
  exp: 420,
  levelExp: 120,
  levelStep: 300,
  remaining: 180,
  downloadCredits: 3,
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
  reports: {
    documents: 1,
    total: 2,
    items: [
      {
        title: 'Đề cương Giải tích 2',
        subject: 'Giải tích 2 (INT2204)',
        reportCount: 2,
        lastReportedAt: '04/12/2026 08:30',
        reasons: [
          { reporter: 'Trần B', at: '03/12/2026 20:00', reason: 'File PDF bị lỗi' },
        ],
      },
    ],
  },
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
      findUnique: jest
        .fn<() => Promise<Record<string, unknown> | null>>()
        .mockResolvedValue(null),
    },
    documentReport: {
      groupBy: jest
        .fn<() => Promise<Record<string, unknown>[]>>()
        .mockResolvedValue([]),
      findFirst: jest
        .fn<() => Promise<Record<string, unknown> | null>>()
        .mockResolvedValue(null),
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

describe('reportReasonText', () => {
  it('rút gọn lý do để điền sẵn vào form (≥ 10 ký tự)', () => {
    const title = 'Mẫu câu giao tiếp sơ cấp 2';

    expect(reportReasonText('Tài liệu Mẫu câu giao tiếp sơ cấp 2 bị thiếu trang', title)).toBe('Thiếu trang');
    expect(reportReasonText('file đó mở không được', title)).toBe('Không mở được tệp');
    expect(reportReasonText('file Cây Quyết Định mở k được', 'Cây Quyết Định')).toBe('Không mở được tệp');
    expect(reportReasonText('tài liệu bị sai nội dung', title)).toBe('Sai nội dung');
  });

  it('chỉ báo lỗi mà không mô tả gì thì để form trống', () => {
    expect(
      reportReasonText('báo lỗi tài liệu Mẫu câu giao tiếp sơ cấp', 'Mẫu câu giao tiếp sơ cấp'),
    ).toBeNull();
  });
});

const ME = 'user-1';
const doc = (id: string, title: string, authorId = 'other', status: 'APPROVED' | 'PENDING' = 'APPROVED') => ({
  id,
  title,
  status,
  authorId,
  subject: { id: 's1', code: 'NN01', name: 'Ngoại ngữ' },
});

describe('AiChatService - sinh viên báo lỗi qua chat', () => {
  const docs = [
    doc('own', 'Mẫu câu giao tiếp sơ cấp', ME),
    doc('d2', 'Mẫu câu giao tiếp sơ cấp 2'),
    doc('d3', 'Cây Quyết Định Và Mạng Nơ-ron'),
    doc('d4', 'Lý thuyết đồ thị và cây'),
  ];

  async function ask(question: string, setup?: (d: ReturnType<typeof createDeps>) => void) {
    const deps = createDeps();
    deps.prisma.document.findMany.mockResolvedValue(docs);
    setup?.(deps);
    const prepared = await deps.service.prepare(student, question);

    return { prepared, deps };
  }

  it('tài liệu của chính mình: không card, không dấu [..]', async () => {
    const { prepared, deps } = await ask('báo lỗi tài liệu Mẫu câu giao tiếp sơ cấp bị thiếu trang');

    expect(prepared.fixedAnswer).toContain('do chính bạn đăng');
    expect(prepared.fixedAnswer).not.toMatch(/\[/);
    expect(prepared.citations).toEqual([]);
    expect(prepared.report).toBeUndefined();
    expect(deps.search.search).not.toHaveBeenCalled();
  });

  it('"sơ cấp 1" không bị nhầm sang bài "sơ cấp" của mình', async () => {
    const { prepared } = await ask('tài liệu Mẫu câu giao tiếp sơ cấp 1 bị thiếu trang');

    expect(prepared.citations).toEqual([]);
    expect(prepared.fixedAnswer).toContain('không thấy tài liệu nào đúng tên');
  });

  it('"sơ cấp 2" ra card đỏ kèm lý do ngắn', async () => {
    const { prepared } = await ask('Tài liệu Mẫu câu giao tiếp sơ cấp 2 bị thiếu trang');

    expect(prepared.report).toBe('user');
    expect(prepared.reportState).toBe('new');
    expect(prepared.reportReason).toBe('Thiếu trang');
    expect(prepared.citations.map((c) => c.documentId)).toEqual(['d2']);
  });

  it('đã báo rồi: trả lời đã báo và không card', async () => {
    const { prepared } = await ask('tài liệu Mẫu câu giao tiếp sơ cấp 2 bị thiếu trang', ({ prisma }) => {
      prisma.documentReport.findFirst.mockResolvedValue({ createdAt: new Date('2026-12-12T02:00:00Z') });
    });

    expect(prepared.fixedAnswer).toContain('đã báo lỗi tài liệu');
    expect(prepared.fixedAnswer).toContain('chờ admin xem xét');
    expect(prepared.citations).toEqual([]);
    expect(prepared.report).toBeUndefined();
  });

  it('chưa gửi báo cáo thì hỏi lại vẫn ra đúng cùng câu trả lời và card', async () => {
    const first = await ask('Tài liệu Mẫu câu giao tiếp sơ cấp 2 bị thiếu trang');
    const second = await ask('Tài liệu Mẫu câu giao tiếp sơ cấp 2 bị thiếu trang');

    expect(second.prepared.fixedAnswer).toBe(first.prepared.fixedAnswer);
    expect(second.prepared.citations).toEqual(first.prepared.citations);
  });

  it('viết tắt "k": vẫn ra card đỏ', async () => {
    const { prepared } = await ask('File Cây Quyết Định Và Mạng Nơ-ron mở k được');

    expect(prepared.report).toBe('user');
    expect(prepared.citations[0].documentId).toBe('d3');
    expect(prepared.reportReason).toBe('Không mở được tệp');
  });

  it('không nêu tên và không có ngữ cảnh: hỏi tên, không card', async () => {
    const { prepared, deps } = await ask('file bị lỗi');

    expect(prepared.fixedAnswer).toContain('tên tài liệu');
    expect(prepared.citations).toEqual([]);
    expect(deps.search.search).not.toHaveBeenCalled();
  });

  it('"file đó mở không được": dùng tài liệu ở lượt trước', async () => {
    const { prepared } = await ask('file đó mở không được', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Tóm tắt...', documentIds: ['d2'] },
        { role: 'user', content: 'Tóm tắt Mau cau giao tiep sơ cấp 2', documentIds: [] },
      ]);
    });

    expect(prepared.fixedAnswer).toContain('Mẫu câu giao tiếp sơ cấp 2');
    expect(prepared.citations.map((c) => c.documentId)).toEqual(['d2']);
  });

  it('có tên tài liệu nhưng không nói "tài liệu": vẫn card đỏ, nhắc câu hỏi còn lại', async () => {
    const { prepared } = await ask('Lý thuyết đồ thị và cây thiếu trang, với lại cho mình biết EXP');

    expect(prepared.report).toBe('user');
    expect(prepared.citations[0].documentId).toBe('d4');
    expect(prepared.fixedAnswer).toContain('gửi lại riêng');
  });

  it.each(['Tài liệu nào hay bị báo lỗi nhất?', 'Có bao nhiêu báo cáo lỗi?'])(
    'sinh viên hỏi số liệu "%s": trả lời ngắn, không nhắc admin',
    async (question) => {
      const { prepared } = await ask(question);

      expect(prepared.fixedAnswer).toBeDefined();
      expect(prepared.fixedAnswer).not.toMatch(/admin/i);
      expect(prepared.citations).toEqual([]);
    },
  );

  it('câu hỏi thường không bị chặn vào luồng báo lỗi', async () => {
    const { prepared } = await ask('tóm tắt tài liệu Cây Quyết Định Và Mạng Nơ-ron');

    expect(prepared.fixedAnswer).toBeUndefined();
  });

  it('"chưa đúng" kèm tên tài liệu: card đỏ, lý do "Nội dung chưa đúng"', async () => {
    const { prepared } = await ask('Tài liệu Mẫu câu giao tiếp sơ cấp 2 chưa đúng');

    expect(prepared.report).toBe('user');
    expect(prepared.citations[0].documentId).toBe('d2');
    expect(prepared.reportReason).toBe('Nội dung chưa đúng');
  });

  it('câu ngắn "hiện tại chưa đúng" nói tiếp tài liệu ở lượt trước: card đỏ', async () => {
    const { prepared } = await ask('hiện tại chưa đúng', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Mô tả...', documentIds: ['d4'] },
      ]);
    });

    expect(prepared.citations.map((c) => c.documentId)).toEqual(['d4']);
  });

  it('"chưa đúng" nhưng không có tên/ngữ cảnh: không chặn luồng hỏi đáp thường', async () => {
    const { prepared } = await ask('hiện tại chưa đúng');

    expect(prepared.fixedAnswer).toBeUndefined();
  });

  it('câu hỏi có/không hay yêu cầu thông tin không bị coi là than phiền', async () => {
    const a = await ask('Cây Quyết Định Và Mạng Nơ-ron có chương 2 không?');
    const b = await ask('tóm tắt Cây Quyết Định Và Mạng Nơ-ron, không cần chi tiết');

    expect(a.prepared.fixedAnswer).toBeUndefined();
    expect(b.prepared.fixedAnswer).toBeUndefined();
  });

  it('"bị trùng với bài khác": báo lỗi với lý do trùng lặp, không hướng dẫn xoá bài', async () => {
    const { prepared } = await ask('Bài Cây Quyết Định Và Mạng Nơ-ron bị trùng với bài khác');

    expect(prepared.report).toBe('user');
    expect(prepared.reportReason).toBe('Nội dung bị trùng lặp');
    expect(prepared.fixedAnswer).not.toContain('Đã chia sẻ');
  });

  it('nêu một tên khác ("đồ thị") thì không lấy tài liệu của lượt trước', async () => {
    const { prepared } = await ask('tài liệu đồ thị bị lỗi', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Đã báo', documentIds: ['d3'], intent: 'report' },
      ]);
    });

    expect(prepared.citations).toEqual([]);
    expect(prepared.fixedAnswer).toContain('không tìm thấy tài liệu');
  });

  it('không nêu tên nào ("tài liệu này bị lỗi") thì lấy tài liệu của lượt trước', async () => {
    const { prepared } = await ask('tài liệu này bị lỗi', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Tóm tắt', documentIds: ['d3'], intent: null },
      ]);
    });

    expect(prepared.citations.map((c) => c.documentId)).toEqual(['d3']);
  });

  it('gõ sai tên: bot hỏi lại, rồi "đúng" thì ra thẻ đỏ của tài liệu đó', async () => {
    const first = await ask('tai lieu li thuyet đo thị cây bị lỗi');

    expect(first.prepared.fixedAnswer).toContain('"Lý thuyết đồ thị và cây"');
    expect(first.prepared.confirmDocumentId).toBe('d4');
    expect(first.prepared.citations).toEqual([]);

    const second = await ask('đúng', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        {
          role: 'assistant',
          content: first.prepared.fixedAnswer,
          documentIds: ['d4'],
          intent: 'report-confirm',
          reportReason: null,
        },
      ]);
    });

    expect(second.prepared.report).toBe('user');
    expect(second.prepared.citations.map((c) => c.documentId)).toEqual(['d4']);
  });

  it('bảo gợi ý sai ("không"): xin tên chính xác, không báo tài liệu đã gợi ý', async () => {
    const { prepared } = await ask('không', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Có phải...', documentIds: ['d4'], intent: 'report-confirm' },
      ]);
    });

    expect(prepared.fixedAnswer).toContain('tên tài liệu chính xác');
    expect(prepared.citations).toEqual([]);
    expect(prepared.report).toBeUndefined();
  });

  it('tin gợi ý chờ xác nhận không bị coi là "tài liệu vừa nói tới"', async () => {
    const { prepared } = await ask('file bị lỗi', ({ prisma }) => {
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Có phải...', documentIds: ['d4'], intent: 'report-confirm' },
      ]);
    });

    expect(prepared.citations).toEqual([]);
  });

  it('"đúng" khi lượt trước không có câu xác nhận: hỏi lại, không đoán theo lượt cũ', async () => {
    const { prepared } = await ask('đúng', ({ prisma }) => {
      // findMany trả mới nhất trước (orderBy createdAt desc).
      prisma.chatMessage.findMany.mockResolvedValue([
        { role: 'assistant', content: 'Chào bạn!', documentIds: [], intent: null },
        { role: 'user', content: 'hi', documentIds: [] },
        { role: 'assistant', content: 'Có phải...', documentIds: ['d4'], intent: 'report-confirm' },
      ]);
    });

    expect(prepared.fixedAnswer).toContain('chưa rõ bạn đang xác nhận');
    expect(prepared.citations).toEqual([]);
  });

  it('"ok", "cảm ơn" không bị coi là xác nhận trơ trọi', async () => {
    const { prepared } = await ask('ok');

    expect(prepared.fixedAnswer).toBeUndefined();
  });

  it('hỏi tài liệu mới chia sẻ thì lấy theo ngày, không tìm theo ngữ nghĩa', async () => {
    const { service, search } = createDeps();

    await service.prepare(student, 'Tài liệu mới được cộng đồng chia sẻ');

    expect(search.popular).toHaveBeenCalledWith({
      includePending: false,
      views: 0,
      rated: 0,
      recent: 3,
    });
    expect(search.search).not.toHaveBeenCalled();
  });

  it('lưu intent và lý do vào tin assistant; lịch sử đọc lại từ cột', async () => {
    const { service, prisma } = createDeps();
    await service.saveExchange(ME, 'q', 'a', ['d2'], { intent: 'report', reportReason: 'Thiếu trang' });

    expect(prisma.chatMessage.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ intent: 'report', reportReason: 'Thiếu trang' }),
      }),
    );
  });
});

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

  it('admin nêu tên tài liệu: chỉ trả một card, không trả tài liệu có tên gần giống', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-a',
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
      {
        documentId: 'doc-b',
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-12-01T10:00:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-a',
        title: 'Mẫu câu giao tiếp sơ cấp',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
      {
        id: 'doc-b',
        title: 'Mẫu câu giao tiếp sơ cấp 1',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
    ]);

    const prepared = await service.prepare(
      admin,
      'Mẫu câu giao tiếp sơ cấp có ai báo lỗi không?',
    );

    expect(prepared.citations).toHaveLength(1);
    expect(prepared.citations[0].documentId).toBe('doc-a');
  });

  it('admin hỏi ai vừa báo lỗi: chỉ trả một card của lượt báo gần nhất', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-a',
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
      {
        documentId: 'doc-b',
        _count: { _all: 5 },
        _max: { createdAt: new Date('2026-12-01T10:00:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-a',
        title: 'Tài liệu A',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
      {
        id: 'doc-b',
        title: 'Tài liệu B',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
    ]);

    const prepared = await service.prepare(admin, 'Ai vừa báo lỗi?');

    expect(prepared.citations).toHaveLength(1);
    // Lượt báo gần nhất là của doc-a, dù doc-b có nhiều lượt báo hơn.
    expect(prepared.citations[0].documentId).toBe('doc-a');
  });

  it('admin hỏi "báo cáo mới nhất" vẫn nhận một card của lượt báo gần nhất', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-a',
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-12-12T06:23:00Z') },
      },
      {
        documentId: 'doc-b',
        _count: { _all: 4 },
        _max: { createdAt: new Date('2026-12-01T10:00:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-a',
        title: 'Lý thuyết đồ thị và cây',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Toán rời rạc' },
      },
      {
        id: 'doc-b',
        title: 'Tài liệu B',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Toán rời rạc' },
      },
    ]);

    const prepared = await service.prepare(admin, 'Báo cáo mới nhất là gì?');

    expect(prepared.report).toBe('admin');
    expect(prepared.citations).toHaveLength(1);
    expect(prepared.citations[0].documentId).toBe('doc-a');
  });

  it('admin hỏi tài liệu không bị báo lỗi: không trả card của tài liệu khác', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-graph',
        _count: { _all: 3 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-graph',
        title: 'Lý thuyết đồ thị và cây',
        status: 'APPROVED',
        subject: { id: 's1', code: 'MTH', name: 'Toán rời rạc' },
      },
      {
        id: 'doc-decision',
        title: 'Cây Quyết Định Và Mạng Nơ-ron',
        status: 'PENDING',
        subject: { id: 's1', code: 'MTH', name: 'Toán rời rạc' },
        _count: { reports: 0 },
      },
    ]);

    const prepared = await service.prepare(
      admin,
      'Cây Quyết Định Và Mạng Nơ-ron có ai báo lỗi k',
    );

    // Chỉ trùng chữ "cây": câu trả lời nói tài liệu không bị báo lỗi nên không có card.
    expect(prepared.report).toBe('admin');
    expect(prepared.citations).toEqual([]);
  });

  it('admin hỏi bài đang chờ duyệt chưa bị báo: không trả card báo lỗi nào', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-1',
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
      {
        documentId: 'doc-2',
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-12-11T09:00:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-1',
        title: 'Mẫu câu giao tiếp sơ cấp 1',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
      {
        id: 'doc-2',
        title: 'Lý thuyết đồ thị và cây',
        status: 'APPROVED',
        subject: { id: 's2', code: 'MTH', name: 'Toán rời rạc' },
      },
      {
        id: 'doc-pending',
        title: 'Phát âm và từ vựng cơ bản',
        status: 'PENDING',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
        _count: { reports: 0 },
      },
    ]);

    const prepared = await service.prepare(
      admin,
      'bài Phát âm và từ vựng cơ bản có báo lỗi gì k',
    );

    // Bài chưa có lượt báo nào: câu trả lời là "chưa bị báo lỗi", không kèm card.
    expect(prepared.report).toBe('admin');
    expect(prepared.citations).toEqual([]);
  });

  it('admin bảo "báo lỗi bài này" mà chưa nêu tên: không trả card nào', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-1',
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-1',
        title: 'Mẫu câu giao tiếp sơ cấp 1',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
    ]);

    const prepared = await service.prepare(admin, 'Báo lỗi bài này giúp tôi');

    expect(prepared.report).toBe('admin');
    expect(prepared.citations).toEqual([]);
  });

  it('admin hỏi danh sách tài liệu bị báo lỗi: trả tối đa ba card', async () => {
    const { service, prisma } = createDeps();
    prisma.documentReport.groupBy.mockResolvedValueOnce([
      {
        documentId: 'doc-1',
        _count: { _all: 2 },
        _max: { createdAt: new Date('2026-12-12T16:42:00Z') },
      },
      {
        documentId: 'doc-2',
        _count: { _all: 1 },
        _max: { createdAt: new Date('2026-12-11T09:00:00Z') },
      },
    ]);
    prisma.document.findMany.mockResolvedValueOnce([
      {
        id: 'doc-1',
        title: 'Mẫu câu giao tiếp sơ cấp 1',
        status: 'APPROVED',
        subject: { id: 's1', code: 'TQ1', name: 'Tiếng Trung sơ cấp' },
      },
      {
        id: 'doc-2',
        title: 'Lý thuyết đồ thị và cây',
        status: 'APPROVED',
        subject: { id: 's2', code: 'MTH', name: 'Toán rời rạc' },
      },
    ]);

    const prepared = await service.prepare(
      admin,
      'danh sách tài liệu bị báo lỗi',
    );

    expect(prepared.citations.map((citation) => citation.documentId)).toEqual([
      'doc-1',
      'doc-2',
    ]);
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

    const history = await service.history(student, 20);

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

  it('lịch sử trả về card cho từng loại câu hỏi, frontend không phải đoán lại', async () => {
    const { service, prisma } = createDeps();
    prisma.chatMessage.findMany.mockResolvedValue([
      {
        id: 'a1',
        role: 'assistant',
        content: 'trả lời 1',
        documentIds: ['doc-1'],
        createdAt: new Date('2026-12-01T10:03:00Z'),
      },
      {
        id: 'q1',
        role: 'user',
        content: 'tài liệu Mẫu câu giao tiếp sơ cấp bị thiếu trang',
        documentIds: [],
        createdAt: new Date('2026-12-01T10:02:00Z'),
      },
      {
        id: 'a2',
        role: 'assistant',
        content: 'trả lời 2',
        documentIds: [],
        createdAt: new Date('2026-12-01T10:01:00Z'),
      },
      {
        id: 'q2',
        role: 'user',
        content: 'tài liệu nào hay bị báo lỗi nhất?',
        documentIds: [],
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
    ]);

    const history = await service.history(student, 20);

    // Sinh viên báo lỗi tài liệu ⇒ card đỏ; câu hỏi số liệu (bị chặn) ⇒ không card.
    expect(history[3]).toMatchObject({ id: 'a1', intent: 'report', reportState: 'new' });
    expect(history[1].intent).toBeUndefined();
  });

  it('lịch sử đánh dấu card đã báo lỗi hoặc bài của chính mình', async () => {
    const { service, prisma } = createDeps();
    prisma.chatMessage.findMany.mockResolvedValue([
      {
        id: 'a2',
        role: 'assistant',
        content: 'trả lời 2',
        documentIds: ['doc-own'],
        createdAt: new Date('2026-12-01T10:03:00Z'),
      },
      {
        id: 'q2',
        role: 'user',
        content: 'tài liệu của mình bị sai nội dung',
        documentIds: [],
        createdAt: new Date('2026-12-01T10:02:00Z'),
      },
      {
        id: 'a1',
        role: 'assistant',
        content: 'trả lời 1',
        documentIds: ['doc-reported'],
        createdAt: new Date('2026-12-01T10:01:00Z'),
      },
      {
        id: 'q1',
        role: 'user',
        content: 'tài liệu Mẫu câu giao tiếp bị thiếu trang',
        documentIds: [],
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
    ]);
    prisma.document.findMany.mockResolvedValue([
      {
        id: 'doc-own',
        title: 'Bài của tôi',
        authorId: 'user-1',
        ratingAvg: 4.5,
        status: 'APPROVED',
        subject: { name: 'Tiếng Trung sơ cấp' },
      },
      {
        id: 'doc-reported',
        title: 'Bài người khác',
        authorId: 'user-2',
        ratingAvg: 4.1,
        status: 'APPROVED',
        subject: { name: 'Tiếng Trung sơ cấp' },
      },
    ]);
    prisma.documentReport.findMany.mockResolvedValue([{ documentId: 'doc-reported' }]);

    const history = await service.history(student, 20);

    expect(history[3]).toMatchObject({ id: 'a2', reportState: 'own' });
    expect(history[1]).toMatchObject({ id: 'a1', reportState: 'reported' });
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

    expect(search.popular).toHaveBeenCalledWith({
      includePending: false,
      views: 3,
      rated: 0,
      recent: 0,
    });
    expect(search.search).not.toHaveBeenCalled();
    expect(prepared.citations[0].documentId).toBe('doc-hot');
    expect(prisma.chatMessage.count).toHaveBeenCalled();
  });

  it('hỏi đánh giá cao trả cả tài liệu xếp theo lượt xem lẫn điểm đánh giá', async () => {
    const { service, search } = createDeps();

    await service.prepare(admin, 'tài liệu đánh giá cao và nhiều lượt xem');

    expect(search.popular).toHaveBeenCalledWith({
      includePending: true,
      views: 3,
      rated: 3,
      recent: 0,
    });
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