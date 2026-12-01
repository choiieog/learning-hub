import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';
import loadConfiguration from '../../config/configuration';
import {
  createIdleDeadline,
  GEMINI_TIMEOUT_MS,
  GeminiTimeoutError,
  withGeminiTimeout,
} from './gemini-timeout';

/**
 * Cổng duy nhất gọi Google Gemini từ backend.
 *
 * - API key chỉ đọc từ `process.env` (qua `configuration.ts`), không bao giờ trả về client.
 * - Embed theo lô 20 để giảm số request và tránh payload quá lớn.
 * - Retry đúng một lần cho lỗi tạm thời (429/5xx/timeout); lỗi cấu hình thì fail ngay.
 * - Mọi lời gọi có deadline 30s tường minh (`gemini-timeout.ts`), không phụ thuộc mặc định SDK.
 *
 * Vector 1536 chiều khớp cột `vector(1536)` của `DocumentChunk`; đổi `AI_EMBED_DIM`
 * bắt buộc phải migrate lại cột và re-index toàn bộ.
 */

export type EmbedTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface ChatStreamRequest {
  /** Lịch sử + câu hỏi mới, dựng bằng `prompt.ts`. */
  contents: {
    role: 'user' | 'model';
    parts: { text: string }[];
  }[];
  systemInstruction: string;
}

/** Số đoạn mỗi request embed — dưới giới hạn batch của Gemini, đủ nhỏ để retry rẻ. */
const EMBED_BATCH_SIZE = 20;

@Injectable()
export class GeminiClient {
  private readonly logger = new Logger(GeminiClient.name);
  private readonly config = loadConfiguration().ai;
  private sdk: GoogleGenAI | null = null;

  /** false khi thiếu GEMINI_API_KEY: nơi gọi phải bỏ qua tính năng AI, không throw lúc khởi động. */
  get enabled(): boolean {
    return Boolean(this.config.apiKey);
  }

  get dimensions(): number {
    return this.config.embedDimensions;
  }

  get embedModel(): string {
    return this.config.embedModel;
  }

  get chatModel(): string {
    return this.config.chatModel;
  }

  /**
   * Embed danh sách text, giữ đúng thứ tự đầu vào.
   * `RETRIEVAL_DOCUMENT` khi index tài liệu, `RETRIEVAL_QUERY` khi embed câu hỏi —
   * Gemini tối ưu hai phía khác nhau nên không được dùng lẫn.
   */
  async embedTexts(
    texts: string[],
    taskType: EmbedTaskType,
  ): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    if (texts.some((text) => !text.trim())) {
      throw new Error('Không embed text rỗng: lọc chunk rỗng trước khi gọi.');
    }

    const client = this.requireClient();
    const vectors: number[][] = [];

    for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
      const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
      const response = await this.callWithDeadline(
        `embed ${start}–${start + batch.length - 1}/${texts.length}`,
        (signal) =>
          client.models.embedContent({
            model: this.config.embedModel,
            contents: batch,
            config: {
              taskType,
              outputDimensionality: this.config.embedDimensions,
              abortSignal: signal,
            },
          }),
      );

      const embeddings = response.embeddings ?? [];

      if (embeddings.length !== batch.length) {
        throw new ServiceUnavailableException(
          `Trợ lý AI trả về ${embeddings.length} vector cho ${batch.length} đoạn văn.`,
        );
      }

      for (const embedding of embeddings) {
        const values = embedding.values ?? [];

        if (values.length !== this.config.embedDimensions) {
          throw new ServiceUnavailableException(
            `Vector embedding có ${values.length} chiều, cấu hình cần ` +
              `${this.config.embedDimensions}. Kiểm tra AI_EMBED_DIM và model.`,
          );
        }

        vectors.push(values);
      }
    }

    return vectors;
  }

  /**
   * Gọi model một lần, yêu cầu trả JSON (dùng cho kiểm duyệt tài liệu).
   * Trả text thô — nơi gọi tự parse và xử lý JSON hỏng.
   */
  async generateJson(request: {
    systemInstruction: string;
    prompt: string;
  }): Promise<string> {
    const client = this.requireClient();
    const response = await this.callWithDeadline('review', (signal) =>
      client.models.generateContent({
        model: this.config.chatModel,
        contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        config: {
          systemInstruction: request.systemInstruction,
          temperature: 0.2,
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
          abortSignal: signal,
        },
      }),
    );

    const text = response.text;

    if (!text?.trim()) {
      throw new ServiceUnavailableException(
        'Trợ lý AI không trả về nội dung kiểm tra. Vui lòng thử lại.',
      );
    }

    return text;
  }

  /**
   * Stream câu trả lời của model chat. Generator chỉ nhả phần text của từng chunk;
   * lỗi giữa stream để nơi gọi quyết định (ghi SSE error rồi đóng kết nối).
   */
  async *streamAnswer(request: ChatStreamRequest): AsyncGenerator<string> {
    const client = this.requireClient();
    // Stream không có deadline tổng (câu trả lời dài hợp lệ vẫn được gửi): 30s không có
    // chunk mới mới bị coi là treo và abort.
    const deadline = createIdleDeadline();

    try {
      const stream = await this.withRetry('chat', () =>
        client.models.generateContentStream({
          model: this.config.chatModel,
          contents: request.contents,
          config: {
            systemInstruction: request.systemInstruction,
            // Thấp để bám tài liệu; trần token để một câu trả lời không đốt hạn mức.
            temperature: 0.3,
            maxOutputTokens: 1024,
            abortSignal: deadline.signal,
          },
        }),
      );

      for await (const chunk of stream) {
        deadline.touch();
        const text = chunk.text;

        if (text) {
          yield text;
        }
      }
    } catch (error) {
      if (deadline.signal.aborted) {
        throw this.timeoutFailure('chat');
      }

      throw error;
    } finally {
      deadline.stop();
    }
  }

  private requireClient(): GoogleGenAI {
    if (!this.config.apiKey) {
      throw new ServiceUnavailableException(
        'Trợ lý AI chưa được cấu hình: thiếu GEMINI_API_KEY trong backend-app/.env',
      );
    }

    this.sdk ??= new GoogleGenAI({ apiKey: this.config.apiKey });

    return this.sdk;
  }

  /**
   * Một lời gọi Gemini dưới deadline 30s, retry nằm trong cùng ngân sách thời gian.
   * Hết giờ ⇒ 503 với câu thân thiện thay vì treo request.
   */
  private async callWithDeadline<T>(
    label: string,
    call: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    try {
      return await withGeminiTimeout((signal) =>
        this.withRetry(label, () => call(signal)),
      );
    } catch (error) {
      if (error instanceof GeminiTimeoutError) {
        throw this.timeoutFailure(label);
      }

      throw error;
    }
  }

  private timeoutFailure(label: string): ServiceUnavailableException {
    this.logger.error(
      `Gemini ${label} quá ${GEMINI_TIMEOUT_MS / 1000}s, đã huỷ lời gọi.`,
    );

    return new ServiceUnavailableException(
      'Trợ lý AI phản hồi quá lâu. Vui lòng thử lại sau ít phút.',
    );
  }

  /** Gọi lại một lần cho lỗi tạm thời; lỗi cấu hình (401/403/404) ném luôn. */
  private async withRetry<T>(
    label: string,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!isRetryable(error)) {
        this.logger.error(`Gemini ${label} thất bại: ${errorMessage(error)}`);
        throw new ServiceUnavailableException(
          'Trợ lý AI đang gặp sự cố. Vui lòng thử lại sau ít phút.',
        );
      }

      this.logger.warn(
        `Gemini ${label} lỗi tạm thời, thử lại 1 lần: ${errorMessage(error)}`,
      );

      try {
        return await run();
      } catch (retryError) {
        this.logger.error(
          `Gemini ${label} thất bại sau khi thử lại: ${errorMessage(retryError)}`,
        );
        throw new ServiceUnavailableException(
          'Trợ lý AI đang quá tải. Vui lòng thử lại sau ít phút.',
        );
      }
    }
  }
}

function isRetryable(error: unknown): boolean {
  const status =
    (error as { status?: unknown }).status ??
    (error as { code?: unknown }).code;

  if (typeof status === 'number' && (status === 429 || status >= 500)) {
    return true;
  }

  return /timeout|ETIMEDOUT|ECONNRESET|fetch failed|\b429\b|\b50[234]\b/i.test(
    errorMessage(error),
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
