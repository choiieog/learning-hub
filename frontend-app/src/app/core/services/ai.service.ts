import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, map } from 'rxjs';
import { API_BASE_URL } from '../constants/api.constants';
import {
  AiChatEvent,
  AiCitation,
  AiHistoryMessage,
  AiSearchHit,
  AiSearchResult,
  ApiResponse,
  ReportCardState,
} from '../models';
import { SseParser } from '../utils/sse.util';
import { AuthService } from './auth.service';

/** Lỗi khi gọi trợ lý AI, giữ `code` để UI xử lý riêng (hết hạn mức, chưa cấu hình). */
export class AiChatError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'AiChatError';
  }
}

export interface ChatHandlers {
  onDelta: (text: string) => void;
  onDone: (
    citations: AiCitation[],
    messageId: string,
    intent?: 'report' | 'admin-report',
    reportReason?: string,
    reportState?: ReportCardState,
  ) => void;
  /** Lỗi giữa stream do backend báo (SSE `error`). */
  onError: (message: string) => void;
}

/**
 * Gọi trợ lý AI.
 *
 * Chat dùng `fetch` + `ReadableStream` thay vì `HttpClient`/`EventSource`:
 * - `EventSource` không gửi được header `Authorization` (access token nằm trong memory);
 * - `HttpClient` buffer toàn bộ response, không nhận được từng đoạn.
 *
 * Access token hết hạn giữa phiên: refresh một lần rồi gửi lại request (giống
 * `errorInterceptor` cho các API thường).
 */
@Injectable({ providedIn: 'root' })
export class AiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly baseUrl = `${API_BASE_URL}/ai`;

  /** Tìm tài liệu theo ngữ nghĩa (không gọi model trả lời). */
  search(query: string, limit = 6): Observable<AiSearchHit[]> {
    return this.http
      .get<ApiResponse<AiSearchResult>>(`${this.baseUrl}/search`, {
        params: { q: query, limit },
      })
      .pipe(map((res) => res.data.items));
  }

  history(limit = 20): Observable<AiHistoryMessage[]> {
    return this.http
      .get<ApiResponse<AiHistoryMessage[]>>(`${this.baseUrl}/messages`, {
        params: { limit },
      })
      .pipe(map((res) => res.data));
  }

  clear(): Observable<{ deleted: number }> {
    return this.http
      .delete<ApiResponse<{ deleted: number }>>(`${this.baseUrl}/messages`)
      .pipe(map((res) => res.data));
  }

  /**
   * Gửi câu hỏi và đẩy từng đoạn về `handlers`.
   * `signal` để nơi gọi dừng stream (đóng panel, bấm Dừng).
   */
  async chat(
    message: string,
    handlers: ChatHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    let response = await this.send(message, signal);

    if (response.status === 401) {
      await this.refreshSession();
      response = await this.send(message, signal);
    }

    if (!response.ok) {
      throw await toChatError(response);
    }

    if (!response.body) {
      throw new AiChatError('Trình duyệt không hỗ trợ đọc stream.', response.status);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          dispatch(event as AiChatEvent, handlers);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  private send(message: string, signal?: AbortSignal): Promise<Response> {
    return fetch(`${this.baseUrl}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.auth.token() ? { Authorization: `Bearer ${this.auth.token()}` } : {}),
      },
      body: JSON.stringify({ message }),
      credentials: 'same-origin',
      signal,
    });
  }

  private async refreshSession(): Promise<void> {
    try {
      await firstValueFrom(this.auth.refreshAccessToken());
    } catch {
      throw new AiChatError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', 401);
    }
  }
}

function dispatch(event: AiChatEvent, handlers: ChatHandlers): void {
  switch (event.type) {
    case 'delta':
      handlers.onDelta(event.text);
      break;
    case 'done':
      handlers.onDone(
        event.citations ?? [],
        event.messageId,
        event.intent,
        event.reportReason,
        event.reportState,
      );
      break;
    case 'error':
      handlers.onError(event.message);
      break;
  }
}

/** Đọc envelope lỗi của backend (`{message, code}`) để giữ đúng thông báo tiếng Việt. */
async function toChatError(response: Response): Promise<AiChatError> {
  const body: unknown = await response.json().catch(() => null);
  const record = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawMessage = record['message'];
  const message = Array.isArray(rawMessage)
    ? rawMessage.join(' ')
    : typeof rawMessage === 'string'
      ? rawMessage
      : 'Không gọi được trợ lý AI. Vui lòng thử lại.';
  const code = typeof record['code'] === 'string' ? record['code'] : undefined;

  return new AiChatError(message, response.status, code);
}
