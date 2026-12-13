import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TRANSACTION_OPTIONS } from '../../../common/constants/transaction.constants';
import { DocumentStatus } from '../../../common/enums/document-status.enum';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import {
  EMBEDDING_DIMENSIONS,
  MAX_CHUNKS_PER_DOCUMENT,
} from '../ai.constants';
import { chunkDocumentText } from './chunking';
import { StorageService } from '../../../infra/storage/storage.service';
import { collectDocumentText, type TextSourceFile } from './document-text';
import { GeminiClient } from '../gemini.client';

/**
 * Tạo index cho trợ lý AI: đọc tài liệu đã duyệt → trích text → cắt chunk → embed
 * → ghi `DocumentChunk`.
 *
 * Chạy ở hai chỗ:
 * 1. ngay sau khi admin duyệt tài liệu (`DocumentsService.approve`);
 * 2. script `npm run ai:index` để backfill tài liệu cũ hoặc re-index sau khi đổi model.
 *
 * Không ném lỗi ra ngoài khi được gọi từ luồng duyệt (xem `DocumentsService.indexForAi`):
 * tài liệu đã duyệt không được biến thành lỗi 500 chỉ vì AI/Gemini trục trặc.
 */

export interface AiIndexResult {
  documentId: string;
  status: 'indexed' | 'skipped';
  chunks: number;
  /**
   * Vì sao bỏ qua: `missing-api-key` | `not-found` | `not-approved` | `no-text`.
   */
  reason?: string;
}

export interface AiIndexSummary {
  scanned: number;
  indexed: number;
  skipped: number;
  failed: number;
  chunks: number;
}

interface IndexableDocument {
  id: string;
  title: string;
  description: string | null;
  status: string;
  subject: { code: string; name: string };
  files: TextSourceFile[];
}

const DOCUMENT_FOR_INDEX_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  subject: { select: { code: true, name: true } },
  files: { select: { publicId: true, name: true, mimeType: true } },
} as const;

@Injectable()
export class AiIndexService {
  private readonly logger = new Logger(AiIndexService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gemini: GeminiClient,
    /** Đọc file qua driver đang bật; thiếu (test/script cũ) thì trích text đọc đĩa. */
    private readonly storage?: StorageService,
  ) {}

  /**
   * Index một tài liệu. Idempotent: xoá chunk cũ rồi ghi lại, nên gọi lại bao nhiêu
   * lần cũng không nhân đôi dữ liệu.
   */
  async indexDocument(documentId: string): Promise<AiIndexResult> {
    if (!this.gemini.enabled) {
      return { documentId, status: 'skipped', chunks: 0, reason: 'missing-api-key' };
    }

    if (this.gemini.dimensions !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `AI_EMBED_DIM=${this.gemini.dimensions} không khớp cột vector(${EMBEDDING_DIMENSIONS}). ` +
          'Đổi chiều vector phải migrate lại cột `embedding` và re-index toàn bộ.',
      );
    }

    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: DOCUMENT_FOR_INDEX_SELECT,
    });

    if (!document) {
      return { documentId, status: 'skipped', chunks: 0, reason: 'not-found' };
    }

    // Chỉ tài liệu công khai mới được đưa vào trợ lý AI: chunk của bài PENDING
    // không được lọt ra cho sinh viên khác qua tìm kiếm ngữ nghĩa.
    if (document.status !== DocumentStatus.APPROVED) {
      return { documentId, status: 'skipped', chunks: 0, reason: 'not-approved' };
    }

    const text = await collectDocumentText(
      document.files,
      this.storage?.readBytes.bind(this.storage),
    );
    const chunks = text
      ? chunkDocumentText(text).slice(0, MAX_CHUNKS_PER_DOCUMENT)
      : [];

    if (chunks.length === 0) {
      // Không có text (PDF scan, file rỗng) → bỏ chunk cũ để trợ lý AI không trích dẫn nội dung cũ.
      await this.prisma.documentChunk.deleteMany({ where: { documentId } });
      return { documentId, status: 'skipped', chunks: 0, reason: 'no-text' };
    }

    if (chunks.length === MAX_CHUNKS_PER_DOCUMENT) {
      this.logger.warn(
        `Tài liệu ${documentId} bị cắt ở ${MAX_CHUNKS_PER_DOCUMENT} chunk (MAX_CHUNKS_PER_DOCUMENT).`,
      );
    }

    // Tiêu đề + môn được ghép vào text đem embed (không ghép vào `content` đã lưu)
    // để câu hỏi kiểu "đề cương môn X" khớp cả khi thân file không nhắc tên môn.
    const header = buildHeader(document);
    const vectors = await this.gemini.embedTexts(
      chunks.map((chunk) => `${header}\n\n${chunk.content}`),
      'RETRIEVAL_DOCUMENT',
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.documentChunk.deleteMany({ where: { documentId } });

      for (const [position, chunk] of chunks.entries()) {
        // Cột `embedding` là kiểu native nên không ghi được qua Prisma create;
        // truyền vector dạng literal `[0.1,0.2,...]` rồi cast ::vector.
        const vector = `[${vectors[position].join(',')}]`;

        await tx.$executeRaw`
          INSERT INTO "DocumentChunk"
            ("id", "documentId", "chunkIndex", "content", "tokenCount", "embedding", "createdAt")
          VALUES
            (${randomUUID()}, ${documentId}, ${chunk.index}, ${chunk.content},
             ${chunk.tokenCount}, ${vector}::vector, NOW())
        `;
      }
    }, TRANSACTION_OPTIONS);

    return { documentId, status: 'indexed', chunks: chunks.length };
  }

  /**
   * Backfill mọi tài liệu APPROVED. Mặc định bỏ qua tài liệu đã có chunk;
   * `force` để re-index (sau khi đổi model/chiều vector hoặc sửa chunking).
   */
  async indexApprovedDocuments(
    options: { force?: boolean; log?: (message: string) => void } = {},
  ): Promise<AiIndexSummary> {
    const log = options.log ?? (() => undefined);
    const summary: AiIndexSummary = {
      scanned: 0,
      indexed: 0,
      skipped: 0,
      failed: 0,
      chunks: 0,
    };

    const documents = await this.prisma.document.findMany({
      where: { status: DocumentStatus.APPROVED },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        title: true,
        _count: { select: { chunks: true } },
      },
    });

    summary.scanned = documents.length;

    for (const [position, document] of documents.entries()) {
      if (!options.force && document._count.chunks > 0) {
        summary.skipped += 1;
        continue;
      }

      log(`[${position + 1}/${documents.length}] ${document.title}`);

      try {
        const result = await this.indexDocument(document.id);

        if (result.status === 'indexed') {
          summary.indexed += 1;
          summary.chunks += result.chunks;
          log(`   ${result.chunks} chunk`);
        } else {
          summary.skipped += 1;
          log(`   bỏ qua: ${result.reason ?? 'không rõ'}`);
        }
      } catch (error) {
        summary.failed += 1;
        log(`   lỗi: ${errorMessage(error)}`);
      }
    }

    return summary;
  }
}

function buildHeader(document: IndexableDocument): string {
  const lines = [
    `Tài liệu: ${document.title}`,
    `Môn: ${document.subject.name} (${document.subject.code})`,
  ];

  if (document.description?.trim()) {
    lines.push(`Mô tả: ${document.description.trim()}`);
  }

  return lines.join('\n');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
