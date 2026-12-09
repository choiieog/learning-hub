import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  createIdleDeadline,
  GEMINI_TIMEOUT_MS,
  GeminiTimeoutError,
  withGeminiTimeout,
} from './gemini-timeout';

/** Promise treo tới khi bị abort — mô phỏng request Gemini không trả lời. */
function pendingUntilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), {
      once: true,
    });
  });
}

describe('withGeminiTimeout', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('trả kết quả khi lời gọi xong trước 30s', async () => {
    const result = await withGeminiTimeout(async () => 'ok');

    expect(result).toBe('ok');
  });

  it('abort và ném GeminiTimeoutError khi quá 30s', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    const call = withGeminiTimeout((givenSignal) => {
      signal = givenSignal;
      return pendingUntilAborted(givenSignal);
    });

    jest.advanceTimersByTime(GEMINI_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);

    jest.advanceTimersByTime(1);

    await expect(call).rejects.toBeInstanceOf(GeminiTimeoutError);
    expect(signal?.aborted).toBe(true);
  });

  it('giữ nguyên lỗi khác để withRetry xử lý tiếp', async () => {
    const failure = Object.assign(new Error('429 rate limit'), { status: 429 });

    await expect(
      withGeminiTimeout(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});

describe('createIdleDeadline', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('abort sau 30s không có dữ liệu', () => {
    jest.useFakeTimers();
    const deadline = createIdleDeadline();

    jest.advanceTimersByTime(GEMINI_TIMEOUT_MS - 1);
    expect(deadline.signal.aborted).toBe(false);

    jest.advanceTimersByTime(1);
    expect(deadline.signal.aborted).toBe(true);

    deadline.stop();
  });

  it('mỗi chunk đếm lại 30s nên stream dài không bị cắt', () => {
    jest.useFakeTimers();
    const deadline = createIdleDeadline();

    jest.advanceTimersByTime(20_000);
    deadline.touch();
    jest.advanceTimersByTime(20_000);
    expect(deadline.signal.aborted).toBe(false);

    jest.advanceTimersByTime(10_000);
    expect(deadline.signal.aborted).toBe(true);

    deadline.stop();
  });

  it('stop() huỷ đồng hồ sau khi stream xong', () => {
    jest.useFakeTimers();
    const deadline = createIdleDeadline();

    deadline.stop();
    jest.advanceTimersByTime(GEMINI_TIMEOUT_MS * 2);

    expect(deadline.signal.aborted).toBe(false);
  });
});
