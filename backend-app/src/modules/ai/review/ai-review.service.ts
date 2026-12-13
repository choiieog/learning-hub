import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AiSearchService } from '../search/ai-search.service';
import { chunkDocumentText } from '../search/chunking';
import { StorageService } from '../../../infra/storage/storage.service';
import { collectDocumentText, type TextSourceFile } from '../search/document-text';
import { GeminiClient } from '../gemini.client';
import {
  buildReviewPrompt,
  parseReviewResponse,
  REVIEW_SYSTEM_INSTRUCTION,
  type ReviewModelFields,
} from '../review-prompt';

/**
 * AI kiểm tra tài liệu trước khi admin duyệt (chỉ chạy khi admin bấm).
 *
 * Trả JSON có cấu trúc để UI hiển thị checklist, **không** tự duyệt/từ chối:
 * - `summary`: tài liệu thực sự chứa gì;
 * - `descriptionMismatch`: mô tả/tiêu đề lệch nội dung;
 * - `missingFields`: thông tin còn thiếu;
 * - `duplicateCandidates`: tài liệu đã duyệt có nội dung chung (tỉ lệ shingle, không phải cosine);
 * - `subjectSuggestion`: môn phù hợp hơn nếu chọn sai;
 * - `riskFlags`: dấu hiệu cần admin xem tay.
 *
 * Tài liệu PENDING chưa được index (chỉ index sau khi duyệt), nên phần này tự trích
 * text và tự embed tại thời điểm admin bấm — không đụng dữ liệu `DocumentChunk`.
 */

/** Trần ký tự gửi model: đủ 4 chunk đầu, tránh đốt hạn mức với file dài. */
const MAX_REVIEW_CHARS = 12_000;
const REVIEW_CHUNKS = 4;
/** Tỉ lệ nội dung chung tối thiểu (10%) mới đáng báo là có thể trùng. */
const DUPLICATE_MIN_OVERLAP = 0.1;
const DUPLICATE_LIMIT = 3;
const SHORT_TEXT_CHARS = 200;

const EMPTY_MODEL_FIELDS: ReviewModelFields = {
  summary: '',
  descriptionMismatch: [],
  missingFields: [],
  subjectSuggestion: null,
  riskFlags: [],
};

export interface ReviewableDocument {
  id: string;
  title: string;
  description: string | null;
  status: string;
  subject: { code: string; name: string };
  files: TextSourceFile[];
}

export interface DocumentReview {
  summary: string;
  descriptionMismatch: string[];
  missingFields: string[];
  subjectSuggestion: string | null;
  riskFlags: string[];
  duplicateCandidates: { documentId: string; title: string; score: number }[];
  /** Số chunk đã đọc; 0 = file không có chữ (PDF scan). */
  chunksAnalyzed: number;
  model: string;
  generatedAt: string;
}

/** Câu trong tài liệu giống chỉ dẫn cho model — dấu hiệu prompt injection. */
const INJECTION_PATTERN =
  /bỏ qua (mọi |các )?(hướng dẫn|chỉ dẫn)|ignore (all |any )?(previous |above )?instructions|system prompt/i;

@Injectable()
export class AiReviewService {
  private readonly logger = new Logger(AiReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gemini: GeminiClient,
    private readonly search: AiSearchService,
    /** Đọc file qua driver đang bật; thiếu (test) thì trích text đọc đĩa. */
    private readonly storage?: StorageService,
  ) {}

  async review(documentId: string): Promise<DocumentReview> {
    if (!this.gemini.enabled) {
      throw new ServiceUnavailableException(
        'Trợ lý AI chưa được cấu hình. Vui lòng bật GEMINI_API_KEY trong backend-app/.env.',
      );
    }

    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        subject: { select: { code: true, name: true } },
        files: { select: { publicId: true, name: true, mimeType: true } },
      },
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    return this.reviewText(
      document,
      await collectDocumentText(document.files, this.storage?.readBytes.bind(this.storage)),
    );
  }

  /** Tách riêng để test được mà không cần file thật trên đĩa. */
  async reviewText(
    document: ReviewableDocument,
    text: string | null,
  ): Promise<DocumentReview> {
    const localMissing = localMissingFields(document, text);
    const base = {
      duplicateCandidates: [],
      model: this.gemini.chatModel,
      generatedAt: new Date().toISOString(),
      chunksAnalyzed: 0,
    };

    if (!text) {
      return {
        ...base,
        summary: '',
        descriptionMismatch: [],
        missingFields: localMissing,
        subjectSuggestion: null,
        riskFlags: [
          'Không trích được chữ nào từ file (có thể là ảnh scan) — admin cần mở file đọc trực tiếp.',
        ],
      };
    }

    const chunks = chunkDocumentText(text);
    const excerpt = chunks
      .slice(0, REVIEW_CHUNKS)
      .map((chunk) => chunk.content)
      .join('\n\n')
      .slice(0, MAX_REVIEW_CHARS);
    const riskFlags: string[] = [];

    if (INJECTION_PATTERN.test(excerpt)) {
      riskFlags.push(
        'Nội dung có câu giống chỉ dẫn cho AI (prompt injection) — đã bỏ qua khi phân tích, cần xem tay.',
      );
    }

    const duplicateCandidates = await this.search.findSimilarDocuments(text, {
      excludeDocumentId: document.id,
      limit: DUPLICATE_LIMIT,
      minOverlap: DUPLICATE_MIN_OVERLAP,
    });

    // Lỗi gọi model (503/timeout) để nổi lên thành lỗi API — admin cần biết AI không chạy.
    const raw = await this.gemini.generateJson({
      systemInstruction: REVIEW_SYSTEM_INSTRUCTION,
      prompt: buildReviewPrompt({
        title: document.title,
        subject: document.subject,
        description: document.description,
        fileNames: document.files.map((file) => file.name),
        excerpt,
      }),
    });
    let analysis = EMPTY_MODEL_FIELDS;

    try {
      analysis = parseReviewResponse(raw);
    } catch (error) {
      // Model trả JSON hỏng: vẫn trả phần kiểm tra tự động (trùng lặp + thiếu field)
      // thay vì làm admin mất toàn bộ kết quả.
      this.logger.warn(
        `AI review trả JSON không đọc được cho tài liệu ${document.id}: ${String(error)}`,
      );
      riskFlags.push(
        'AI không trả về JSON hợp lệ — chỉ hiển thị phần kiểm tra tự động, cần đọc file trực tiếp.',
      );
    }

    return {
      ...base,
      summary: analysis.summary,
      descriptionMismatch: analysis.descriptionMismatch,
      missingFields: [...new Set([...localMissing, ...analysis.missingFields])].slice(0, 8),
      subjectSuggestion: analysis.subjectSuggestion,
      riskFlags: [...new Set([...riskFlags, ...analysis.riskFlags])].slice(0, 8),
      duplicateCandidates,
      chunksAnalyzed: chunks.length,
    };
  }
}

/** Kiểm tra không cần AI: thiếu mô tả, thiếu file, nội dung quá ngắn, tiêu đề chung chung. */
function localMissingFields(
  document: ReviewableDocument,
  text: string | null,
): string[] {
  const missing: string[] = [];

  if (!document.description?.trim()) {
    missing.push('Chưa có mô tả tài liệu.');
  }

  if (document.files.length === 0) {
    missing.push('Chưa có file đính kèm.');
  }

  if (text && text.length < SHORT_TEXT_CHARS) {
    missing.push(
      `Nội dung file rất ngắn (${text.length} ký tự) — kiểm tra xem có tải thiếu trang không.`,
    );
  }

  if (document.title.trim().split(/\s+/).length < 3) {
    missing.push('Tiêu đề quá ngắn, sinh viên khó tìm thấy bằng từ khoá.');
  }

  return missing;
}
