/**
 * Trần thời gian cho mọi lời gọi Gemini.
 *
 * SDK có `httpOptions.timeout` nhưng mặc định đổi theo phiên bản và không nói rõ áp cho
 * toàn bộ stream hay từng request, nên backend tự giữ deadline bằng `AbortController`:
 * - embed / review JSON: một deadline 30s cho cả lần gọi (kể cả lần retry bên trong);
 * - chat stream: 30s **không có chunk mới** thì huỷ, để câu trả lời dài hợp lệ không bị cắt.
 *
 * Tách khỏi `GeminiClient` để test được bằng fake timers, không cần mạng.
 */

/** 30 giây — đủ cho một lần embed/tóm tắt và không để sinh viên chờ vô hạn. */
export const GEMINI_TIMEOUT_MS = 30_000;

/** Hết giờ: nơi gọi đổi thành 503 với câu tiếng Việt thân thiện. */
export class GeminiTimeoutError extends Error {
  constructor() {
    super(`Gemini không phản hồi trong ${GEMINI_TIMEOUT_MS / 1000} giây`);
    this.name = 'GeminiTimeoutError';
  }
}

/**
 * Chạy lời gọi với trần 30s. Hết giờ thì abort request đang bay rồi ném `GeminiTimeoutError`.
 * Lỗi khác (429/5xx, lỗi cấu hình) giữ nguyên để `withRetry`/nơi gọi xử lý.
 */
export async function withGeminiTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    return await run(controller.signal);
  } catch (error) {
    // Abort do chính deadline gây ra, không phải lỗi mạng ngẫu nhiên.
    throw controller.signal.aborted ? new GeminiTimeoutError() : error;
  } finally {
    clearTimeout(timer);
  }
}

export interface IdleDeadline {
  /** Gắn vào `config.abortSignal` của SDK. */
  signal: AbortSignal;
  /** Gọi sau mỗi chunk nhận được để đếm lại 30s. */
  touch: () => void;
  /** Huỷ đồng hồ khi stream kết thúc. */
  stop: () => void;
}

/**
 * Đồng hồ cho stream: 30s không có dữ liệu mới thì abort.
 * Trả lời dài gửi đều đặn không bị cắt; model treo giữa chừng thì dừng sau 30s.
 */
export function createIdleDeadline(): IdleDeadline {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  };

  touch();

  return {
    signal: controller.signal,
    touch,
    stop: () => clearTimeout(timer),
  };
}
