import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import type { AiSearchHit } from '../ai.types';
import { GeminiClient } from '../gemini.client';

/**
 * Tìm tài liệu theo ngữ nghĩa: embed câu hỏi → top-k chunk gần nhất bằng pgvector.
 *
 * Model **không** truy vấn DB; chỉ backend chạy SQL này rồi đưa đoạn trích cho model
 * (RAG). Nhờ vậy quyền xem tài liệu vẫn do backend quyết định: sinh viên chỉ nhận
 * chunk của tài liệu APPROVED, admin có thể xem cả PENDING khi kiểm duyệt.
 */

export interface SearchOptions {
  /** Số tài liệu tối đa trả về (đã dedupe theo document). */
  limit: number;
  /** Chỉ tìm trong một môn học. */
  subjectId?: string | null;
  /** Admin: cho phép tài liệu PENDING (admin hỏi về bài đang chờ duyệt). */
  includePending?: boolean;
  /**
   * Bỏ hit dưới ngưỡng tương đồng này (0..1). Chat truyền vào để câu hỏi lạc đề không
   * lọt vào prompt chỉ vì trong DB luôn có chunk gần nhất; `/search` không truyền.
   */
  minScore?: number;
}

/** Một dòng SQL: chunk khớp + metadata tài liệu. */
interface ChunkRow {
  documentId: string;
  content: string;
  /** `embedding <=> query` — cosine distance 0..2 (0 = giống hệt). */
  distance: number | string;
  title: string;
  ratingAvg: number | string;
  status: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
}

/** Số ký tự snippet trả về cho card trích dẫn. */
const SNIPPET_CHARS = 240;

/** Số ký tự nội dung đưa vào prompt — lớn hơn snippet để model đọc đủ ý trong chunk. */
const CONTEXT_CHARS = 2000;

/** Số ký tự tối đa đem embed khi so trùng tài liệu (đủ đại diện, không tốn hạn mức). */
const SIMILARITY_TEXT_CHARS = 6000;

/** Số ứng viên thô lấy từ SQL trước khi lọc theo tỉ lệ trùng nội dung. */
const SIMILARITY_CANDIDATES = 12;

/**
 * Sàn tương đồng embedding để lọt vào vòng đo nội dung. Cosine giữa hai văn bản cùng chủ
 * đề luôn cao, nên chỉ dùng nó để lấy ứng viên, không dùng làm phần trăm hiển thị.
 */
const SIMILARITY_VECTOR_FLOOR = 0.5;

/** Số token liên tiếp trong một shingle khi đo trùng nội dung. */
const SHINGLE_TOKENS = 3;

/**
 * Mẫu câu hỏi xếp hạng, ghép trên câu đã bỏ dấu.
 *
 * Phải là cụm có nghĩa "nhất/nhiều/cao", không chỉ là từ "đánh giá": câu "đánh giá tài liệu
 * này thế nào" hay "bài này có mấy lượt xem" là hỏi nội dung một tài liệu, trả lời bằng tài
 * liệu đó hoặc bằng tìm theo ngữ nghĩa, không phải xếp hạng.
 */
const VIEW_PATTERNS = [
  /\bnhieu luot xem\b/,
  /\bluot xem nhieu\b/,
  /\bxem nhieu\b/,
  /\bnhieu nguoi xem\b/,
  /\bduoc xem nhieu\b/,
  /\bpho bien\b/,
  /\bluot xem\b.*\b(nhat|cao nhat)\b/,
  /\btop\b.*\bluot xem\b/,
];
/**
 * "Tài liệu mới chia sẻ/đăng/tải lên", "mới nhất". Phải đi kèm động từ chia sẻ/đăng… hoặc
 * "nhất": chữ "mới" đơn lẻ ("kiến thức mới", "cách mới") không phải xin danh sách bài mới.
 */
const RECENT_PATTERNS = [
  /\bmoi nhat\b/,
  /\btai lieu moi\b/,
  /\bmoi\b.*\b(chia se|dang|tai len|them|cap nhat)\b/,
  /\b(chia se|dang|tai len)\b.*\bgan day\b/,
];
const RATING_PATTERNS = [
  /\bdanh gia cao\b/,
  /\bdiem danh gia cao\b/,
  /\bnhieu luot danh gia\b/,
  /\bduoc danh gia (cao|tot)\b/,
  /\bdanh gia\b.*\b(cao nhat|tot nhat)\b/,
  /\bnhieu sao\b/,
  /\brating cao\b/,
  /\bchat luong cao\b/,
  /\btop\b.*\bdanh gia\b/,
];

/** Bỏ dấu tiếng Việt để so từ khoá. */
function unaccent(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'đ' ? 'd' : 'D'))
    .toLowerCase();
}

/** Câu hỏi đang hỏi về lượt xem, điểm đánh giá hay cả hai. */
export function rankingIntent(question: string): {
  views: boolean;
  rating: boolean;
  recent: boolean;
} {
  const text = unaccent(question).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // "Bao nhiêu lượt xem?" là hỏi số của một tài liệu cụ thể, không phải xin bảng xếp hạng.
  const asksCount = /\bbao nhieu\b/.test(text);

  return {
    views: !asksCount && VIEW_PATTERNS.some((pattern) => pattern.test(text)),
    rating: !asksCount && RATING_PATTERNS.some((pattern) => pattern.test(text)),
    recent: !asksCount && RECENT_PATTERNS.some((pattern) => pattern.test(text)),
  };
}

export interface PopularOptions {
  /** Admin: tính cả tài liệu PENDING. */
  includePending?: boolean;
  /** Số tài liệu nhiều lượt xem nhất cần lấy (0 = bỏ). */
  views?: number;
  /** Số tài liệu điểm đánh giá cao nhất cần lấy (0 = bỏ). */
  rated?: number;
  /** Số tài liệu mới được chia sẻ gần nhất cần lấy (0 = bỏ). */
  recent?: number;
}

/** Dòng tối thiểu để dựng card xếp hạng. */
interface PopularRow {
  id: string;
  title: string;
  viewCount: number;
  ratingAvg: number | string;
  ratingCount: number;
  status: string;
  publishedAt?: Date | null;
  createdAt?: Date;
  subject: { id: string; code: string; name: string };
}

@Injectable()
export class AiSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gemini: GeminiClient,
  ) {}

  /**
   * Tài liệu xếp theo lượt xem và/hoặc điểm đánh giá (không qua embedding).
   *
   * Dùng cho câu hỏi kiểu "tài liệu nhiều lượt xem nhất" / "đánh giá cao nhất": trả về
   * tối đa 3 tài liệu mỗi loại, kèm số liệu để model trả lời và để frontend dựng card.
   * Trùng tài liệu giữa hai danh sách chỉ xuất hiện một lần (bản nhiều lượt xem đứng trước).
   *
   * Chỉ lấy tài liệu đã có số thật (`viewCount > 0`, `ratingCount > 0`): danh sách toàn số 0
   * không phải "nhiều lượt xem", và trả về nó sẽ làm model bịa ra một bảng xếp hạng rỗng.
   */
  async popular(options: PopularOptions = {}): Promise<AiSearchHit[]> {
    const where = options.includePending ? {} : { status: 'APPROVED' as const };
    const select = {
      id: true,
      title: true,
      viewCount: true,
      ratingAvg: true,
      ratingCount: true,
      status: true,
      publishedAt: true,
      createdAt: true,
      subject: { select: { id: true, code: true, name: true } },
    };
    const limitOf = (value: number | undefined): number =>
      Math.max(0, Math.floor(Number(value) || 0));
    const [viewLimit, ratingLimit, recentLimit] = [
      limitOf(options.views),
      limitOf(options.rated),
      limitOf(options.recent),
    ];

    const [mostViewed, bestRated, newest] = await Promise.all([
      viewLimit > 0
        ? this.prisma.document.findMany({
            where: { ...where, viewCount: { gt: 0 } },
            orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }],
            take: viewLimit,
            select,
          })
        : Promise.resolve([] as PopularRow[]),
      ratingLimit > 0
        ? this.prisma.document.findMany({
            where: { ...where, ratingCount: { gt: 0 } },
            orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }],
            take: ratingLimit,
            select,
          })
        : Promise.resolve([] as PopularRow[]),
      recentLimit > 0
        ? this.prisma.document.findMany({
            where,
            orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
            take: recentLimit,
            select,
          })
        : Promise.resolve([] as PopularRow[]),
    ]);
    const recentIds = new Set(newest.map((row) => row.id));

    const hits: AiSearchHit[] = [];
    const seen = new Set<string>();

    for (const row of [...mostViewed, ...bestRated, ...newest]) {
      if (seen.has(row.id)) {
        continue;
      }

      seen.add(row.id);
      hits.push(popularHit(row, recentIds.has(row.id)));
    }

    return hits;
  }

  async search(question: string, options: SearchOptions): Promise<AiSearchHit[]> {
    const trimmed = question.trim();

    if (!trimmed) {
      return [];
    }

    const [vector] = await this.gemini.embedTexts([trimmed], 'RETRIEVAL_QUERY');
    const rows = await this.queryChunks(`[${vector.join(',')}]`, {
      limit: options.limit,
      subjectId: options.subjectId ?? null,
      includePending: options.includePending ?? false,
    });
    const hits = dedupeSearchHits(rows, options.limit);
    const minScore = options.minScore ?? 0;

    return minScore > 0
      ? hits.filter((hit) => hit.score >= minScore)
      : hits;
  }

  /**
   * Tài liệu đã duyệt có nội dung gần với `text` (dùng cho kiểm tra trùng lặp khi duyệt bài).
   * Embed cả đoạn văn bản thay vì câu hỏi → gọi `embedding <=> ` với chính văn bản tài liệu.
   */
  async findSimilarDocuments(
    text: string,
    options: { excludeDocumentId: string; limit: number; minOverlap: number },
  ): Promise<{ documentId: string; title: string; score: number }[]> {
    const excerpt = text.trim().slice(0, SIMILARITY_TEXT_CHARS);

    if (!excerpt) {
      return [];
    }

    const [vector] = await this.gemini.embedTexts(
      [excerpt],
      'RETRIEVAL_DOCUMENT',
    );
    const rows = await this.queryChunks(`[${vector.join(',')}]`, {
      limit: SIMILARITY_CANDIDATES,
      includePending: false,
      excludeDocumentId: options.excludeDocumentId,
    });
    const candidates = dedupeSearchHits(rows, SIMILARITY_CANDIDATES).filter(
      (hit) => hit.score >= SIMILARITY_VECTOR_FLOOR,
    );
    const texts = await this.documentTexts(candidates.map((hit) => hit.documentId));

    // Cosine embedding không phải "phần trăm nội dung trùng": hai tài liệu cùng chủ đề
    // nhưng khác câu chữ vẫn ~0,8. Phần trăm trả về đo shingle nội dung thật sự chung.
    return candidates
      .map((hit) => ({
        documentId: hit.documentId,
        title: hit.title,
        score: Number(contentOverlap(excerpt, texts.get(hit.documentId) ?? '').toFixed(2)),
      }))
      .filter((hit) => hit.score >= options.minOverlap)
      .sort((left, right) => right.score - left.score)
      .slice(0, options.limit);
  }

  /** Toàn bộ text đã index của các tài liệu ứng viên, ghép theo thứ tự chunk. */
  private async documentTexts(documentIds: string[]): Promise<Map<string, string>> {
    const byDocument = new Map<string, string>();

    if (documentIds.length === 0) {
      return byDocument;
    }

    const rows = await this.prisma.$queryRaw<{ documentId: string; content: string }[]>`
      SELECT "documentId", content
      FROM "DocumentChunk"
      WHERE "documentId" = ANY(${documentIds}::text[])
      ORDER BY "documentId", "chunkIndex"
    `;

    for (const row of rows) {
      byDocument.set(row.documentId, `${byDocument.get(row.documentId) ?? ''} ${row.content}`);
    }

    return byDocument;
  }

  /**
   * Câu SQL dùng chung. Lấy dư (×3) rồi dedupe theo tài liệu: một tài liệu thường có
   * nhiều chunk gần nhau, nếu LIMIT đúng top-k thì kết quả có thể chỉ còn 1–2 tài liệu.
   */
  private async queryChunks(
    literal: string,
    options: {
      limit: number;
      subjectId?: string | null;
      includePending: boolean;
      excludeDocumentId?: string | null;
    },
  ): Promise<ChunkRow[]> {
    const subjectId = options.subjectId ?? null;
    const excludeDocumentId = options.excludeDocumentId ?? null;

    return this.prisma.$queryRaw<ChunkRow[]>`
      SELECT c."documentId",
             c.content,
             c.embedding <=> ${literal}::vector AS distance,
             d.title,
             d."ratingAvg",
             d.status,
             s.id AS "subjectId",
             s.code AS "subjectCode",
             s.name AS "subjectName"
      FROM "DocumentChunk" c
      JOIN "Document" d ON d.id = c."documentId"
      JOIN "Subject" s ON s.id = d."subjectId"
      WHERE c.embedding IS NOT NULL
        AND (${options.includePending}::boolean OR d.status = 'APPROVED')
        AND (${subjectId}::text IS NULL OR d."subjectId" = ${subjectId}::text)
        AND (${excludeDocumentId}::text IS NULL OR c."documentId" <> ${excludeDocumentId}::text)
      ORDER BY c.embedding <=> ${literal}::vector
      LIMIT ${options.limit * 3}
    `;
  }
}

/**
 * Gom nhiều chunk của cùng một tài liệu thành một hit (giữ chunk gần nhất),
 * sắp theo điểm giảm dần rồi cắt đúng `limit`.
 */
export function dedupeSearchHits(
  rows: ChunkRow[],
  limit: number,
): AiSearchHit[] {
  const byDocument = new Map<string, AiSearchHit>();

  for (const row of rows) {
    const score = Math.max(0, 1 - Number(row.distance));

    if (!Number.isFinite(score)) {
      continue;
    }

    const existing = byDocument.get(row.documentId);

    if (existing && existing.score >= score) {
      continue;
    }

    byDocument.set(row.documentId, {
      documentId: row.documentId,
      title: row.title,
      subject: {
        id: row.subjectId,
        code: row.subjectCode,
        name: row.subjectName,
      },
      score: Number(score.toFixed(4)),
      documentStatus: row.status === 'PENDING' ? 'PENDING' : 'APPROVED',
      snippet: makeSnippet(row.content),
      context: makeContext(row.content),
    });
  }

  return [...byDocument.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, limit));
}

/**
 * Tỉ lệ nội dung chung giữa hai văn bản (0..1).
 *
 * So bộ shingle 3 token và chia cho bộ nhỏ hơn: tài liệu ngắn nằm trọn trong tài liệu dài
 * vẫn tính là trùng nhiều, còn hai bài cùng chủ đề nhưng khác câu chữ thì điểm thấp.
 */
export function contentOverlap(left: string, right: string): number {
  const a = tokenShingles(left);
  const b = tokenShingles(right);

  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let shared = 0;
  for (const shingle of a) {
    if (b.has(shingle)) {
      shared += 1;
    }
  }

  return shared / Math.min(a.size, b.size);
}

function tokenShingles(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .slice(0, SIMILARITY_TEXT_CHARS)
    .match(/[\p{L}\p{N}]+/gu) ?? [];
  const shingles = new Set<string>();

  for (let index = 0; index + SHINGLE_TOKENS <= tokens.length; index += 1) {
    shingles.add(tokens.slice(index, index + SHINGLE_TOKENS).join(' '));
  }

  return shingles;
}

/** "120 lượt xem, điểm 4.8/5 từ 12 lượt đánh giá" — cùng một câu cho snippet và context. */
function statsLine(row: PopularRow): string {
  const rating =
    row.ratingCount > 0
      ? `điểm ${Number(row.ratingAvg).toFixed(1)}/5 từ ${row.ratingCount} lượt đánh giá`
      : 'chưa có lượt đánh giá';

  return `${row.viewCount} lượt xem, ${rating}`;
}

/** Hit cho câu hỏi xếp hạng: không có đoạn trích, chỉ có số liệu của tài liệu. */
function popularHit(row: PopularRow, recent = false): AiSearchHit {
  const stats = statsLine(row);
  const shared = (row.publishedAt ?? row.createdAt)?.toISOString().slice(0, 10);

  if (recent && shared) {
    return {
      documentId: row.id,
      title: row.title,
      subject: row.subject,
      score: 0,
      documentStatus: row.status === 'PENDING' ? 'PENDING' : 'APPROVED',
      snippet: `Mới được chia sẻ ngày ${shared}.`,
      context: `Tài liệu mới được chia sẻ ngày ${shared} (${stats}). Đây là thông tin thời gian, không phải nội dung trích từ tệp.`,
    };
  }

  return {
    documentId: row.id,
    title: row.title,
    subject: row.subject,
    // Điểm tương đồng không có nghĩa ở đây; xếp hạng đã nằm trong thứ tự trả về.
    score: 0,
    documentStatus: row.status === 'PENDING' ? 'PENDING' : 'APPROVED',
    snippet: `Số liệu: ${stats}.`,
    context: `Số liệu thống kê của tài liệu này: ${stats}. Đây là số liệu, không phải nội dung trích từ tệp.`,
  };
}

/** Nội dung cho prompt: giữ xuống dòng (dễ đọc) và cắt theo `CONTEXT_CHARS`. */
function makeContext(content: string): string {
  const trimmed = content.trim();

  return trimmed.length > CONTEXT_CHARS
    ? `${trimmed.slice(0, CONTEXT_CHARS).trimEnd()}…`
    : trimmed;
}

/** Một dòng gọn để hiển thị; bỏ xuống dòng thừa của PDF. */
function makeSnippet(content: string): string {
  const single = content.replace(/\s+/g, ' ').trim();

  return single.length > SNIPPET_CHARS
    ? `${single.slice(0, SNIPPET_CHARS).trimEnd()}…`
    : single;
}