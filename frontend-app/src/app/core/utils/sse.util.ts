/**
 * Bóc các frame SSE (`data: {...}\n\n`) từ stream byte đã decode.
 *
 * Backend gửi mỗi event trong một frame, nhưng mạng có thể cắt giữa frame —
 * parser giữ phần dư lại và chỉ trả event khi đã thấy dấu ngăn cách `\n\n`.
 */
export class SseParser {
  private buffer = '';

  /** Nạp một đoạn text (từ `TextDecoder`), trả các payload JSON đã hoàn chỉnh. */
  push(chunk: string): unknown[] {
    this.buffer += chunk;

    const events: unknown[] = [];
    let boundary = this.buffer.indexOf('\n\n');

    while (boundary !== -1) {
      const frame = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);
      events.push(...parseFrame(frame));
      boundary = this.buffer.indexOf('\n\n');
    }

    return events;
  }
}

function parseFrame(frame: string): unknown[] {
  const payloads: unknown[] = [];

  for (const line of frame.split('\n')) {
    if (!line.startsWith('data:')) {
      continue;
    }

    const data = line.slice('data:'.length).trim();

    if (!data) {
      continue;
    }

    try {
      payloads.push(JSON.parse(data));
    } catch {
      // Frame hỏng: bỏ qua thay vì làm sập cả câu trả lời đang stream.
    }
  }

  return payloads;
}
