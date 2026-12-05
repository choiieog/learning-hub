import { jest } from '@jest/globals';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { AiSearchService, contentOverlap, dedupeSearchHits } from './ai-search.service';
import type { GeminiClient } from './gemini.client';

type Row = Parameters<typeof dedupeSearchHits>[0][number];

function row(overrides: Partial<Row>): Row {
  return {
    documentId: 'doc-1',
    content: 'Nội dung đoạn trích',
    distance: 0.2,
    title: 'Đề cương',
    ratingAvg: 4.5,
    status: 'APPROVED',
    subjectId: 'subject-1',
    subjectCode: 'INT2204',
    subjectName: 'Giải tích 2',
    ...overrides,
  };
}

describe('contentOverlap', () => {
  it('trùng khít là 1, khác chủ đề là 0, chung vài cụm thì thấp', () => {
    const text = 'chuẩn hóa dữ liệu giảm dư thừa và dị thường';

    expect(contentOverlap(text, text)).toBe(1);
    expect(contentOverlap(text, 'đạo hàm riêng và tích phân bội')).toBe(0);
    expect(contentOverlap('một hai ba bốn năm sáu', 'một hai ba bảy tám chín')).toBeCloseTo(0.25);
  });
});

describe('dedupeSearchHits', () => {
  it('giữ chunk gần nhất của mỗi tài liệu và sắp theo điểm giảm dần', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: 0.4, content: 'chunk xa' }),
        row({ documentId: 'doc-1', distance: 0.1, content: 'chunk gần' }),
        row({ documentId: 'doc-2', distance: 0.2, content: 'tài liệu 2' }),
      ],
      5,
    );

    expect(hits).toHaveLength(2);
    expect(hits[0].documentId).toBe('doc-1');
    // distance 0.1 → score 0.9
    expect(hits[0].score).toBe(0.9);
    expect(hits[0].snippet).toBe('chunk gần');
    expect(hits[0].context).toBe('chunk gần');
    expect(hits[0].documentStatus).toBe('APPROVED');
    expect(hits[1].documentId).toBe('doc-2');
  });

  it('cắt đúng số tài liệu yêu cầu', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: 0.1 }),
        row({ documentId: 'doc-2', distance: 0.2 }),
        row({ documentId: 'doc-3', distance: 0.3 }),
      ],
      2,
    );

    expect(hits.map((hit) => hit.documentId)).toEqual(['doc-1', 'doc-2']);
  });

  it('bỏ qua distance không hợp lệ và luôn trả ít nhất 1 tài liệu khi limit <= 0', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: Number.NaN }),
        row({ documentId: 'doc-2', distance: 0.3 }),
      ],
      0,
    );

    expect(hits).toHaveLength(1);
    expect(hits[0].documentId).toBe('doc-2');
  });

  it('giữ trạng thái PENDING để admin mở đúng trang duyệt', () => {
    const [hit] = dedupeSearchHits([row({ status: 'PENDING' })], 1);

    expect(hit.documentStatus).toBe('PENDING');
  });

  it('rút gọn snippet dài và bỏ xuống dòng', () => {
    const [hit] = dedupeSearchHits(
      [row({ content: `${'dòng một\n'.repeat(80)}` })],
      1,
    );

    expect(hit.snippet).not.toContain('\n');
    expect(hit.snippet.length).toBeLessThanOrEqual(241);
    expect(hit.snippet.endsWith('…')).toBe(true);
  });
});

/** Mock Prisma trả đúng các dòng SQL đã cho; Gemini trả vector cố định. */
function createService(rows: Row[]): AiSearchService {
  // Service gọi `$queryRaw` như tagged template; mock bỏ qua tham số, trả dòng đã cho.
  const prisma = { $queryRaw: jest.fn<() => Promise<Row[]>>().mockResolvedValue(rows) };
  const gemini = {
    embedTexts: jest.fn<() => Promise<number[][]>>().mockResolvedValue([[1, 0]]),
  };

  return new AiSearchService(
    prisma as unknown as PrismaService,
    gemini as unknown as GeminiClient,
  );
}

describe('AiSearchService.search — ngưỡng điểm', () => {
  // distance 0.6 → score 0.4, dưới AI_MIN_SCORE mặc định (0.55).
  const weak = row({ documentId: 'doc-weak', distance: 0.6 });
  const strong = row({ documentId: 'doc-strong', distance: 0.1 });

  it('loại hit điểm 0.4 khi có ngưỡng, giữ hit điểm 0.9', async () => {
    const service = createService([strong, weak]);

    const hits = await service.search('chuỗi số', { limit: 5, minScore: 0.55 });

    expect(hits.map((hit) => hit.documentId)).toEqual(['doc-strong']);
    expect(hits[0].score).toBe(0.9);
  });

  it('đúng ngưỡng thì giữ lại (score >= minScore)', async () => {
    const service = createService([weak]);

    const hits = await service.search('chuỗi số', { limit: 5, minScore: 0.4 });

    expect(hits.map((hit) => hit.documentId)).toEqual(['doc-weak']);
  });

  it('không truyền ngưỡng (/search) thì vẫn trả hit điểm thấp', async () => {
    const service = createService([weak]);

    const hits = await service.search('chuỗi số', { limit: 5 });

    expect(hits.map((hit) => hit.documentId)).toEqual(['doc-weak']);
  });
});
