import { jest } from '@jest/globals';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { Role } from '../../common/enums/role.enum';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { AiChatService } from './ai-chat.service';
import type { AiSearchService } from './ai-search.service';
import type { GeminiClient } from './gemini.client';
import { NO_RESULTS_ANSWER } from './prompt';
import type { AiSearchHit } from './ai.types';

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
      deleteMany: jest
        .fn<() => Promise<{ count: number }>>()
        .mockResolvedValue({ count: 2 }),
    },
    document: {
      findMany: jest
        .fn<() => Promise<Record<string, unknown>[]>>()
        .mockResolvedValue([]),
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
  };

  return {
    prisma,
    gemini,
    search,
    service: new AiChatService(
      prisma as unknown as PrismaService,
      gemini as unknown as GeminiClient,
      search as unknown as AiSearchService,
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

  it('không gọi model khi không tìm thấy tài liệu liên quan', async () => {
    const { service, search, gemini } = createDeps();
    search.search.mockResolvedValueOnce([]);

    const prepared = await service.prepare(student, 'môn không tồn tại trong kho');

    expect(prepared.fallbackAnswer).toBe(NO_RESULTS_ANSWER);
    expect(prepared.citations).toEqual([]);

    const chunks: string[] = [];
    for await (const text of service.streamAnswer(prepared)) {
      chunks.push(text);
    }

    expect(chunks.join('')).toBe(NO_RESULTS_ANSWER);
    expect(gemini.streamAnswer).not.toHaveBeenCalled();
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
      expect.objectContaining({ where: { userId: 'user-1' }, take: 20 }),
    );
  });
});
