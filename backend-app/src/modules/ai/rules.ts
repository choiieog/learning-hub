import { Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Quy tắc/kịch bản trả lời do admin viết trong `rules/assistant-rules.md`.
 *
 * File được đọc lại ở **mỗi câu hỏi** (vài kB, không đáng kể so với một lời gọi model) để sửa
 * file là bot đổi cách trả lời ngay, không phải khởi động lại. Lỗi đọc file không được làm hỏng
 * chat: trả chuỗi rỗng và prompt chỉ còn phần quy tắc mặc định.
 */

const logger = new Logger('AiAssistantRules');

/**
 * Đường dẫn tính từ gốc `backend-app` (nơi chạy `npm run start:dev`/`npm test` và `node dist/main.js`).
 * Không dùng `__dirname`: Jest chạy ESM nên biến này không tồn tại.
 * `src` đứng trước để sửa file khi dev là thấy ngay; bản build dùng bản đã copy sang `dist`
 * (asset trong `nest-cli.json`).
 */
const RULES_CANDIDATES = [
  join(process.cwd(), 'src', 'modules', 'ai', 'rules', 'assistant-rules.md'),
  join(process.cwd(), 'dist', 'modules', 'ai', 'rules', 'assistant-rules.md'),
];

/** Trần ký tự của khối `<rules>` để prompt không phình theo file. */
export const RULES_CHAR_LIMIT = 12000;

export async function loadAssistantRules(): Promise<string> {
  for (const path of RULES_CANDIDATES) {
    try {
      const raw = await readFile(path, 'utf8');
      const text = raw.trim();

      return text.length > RULES_CHAR_LIMIT
        ? `${text.slice(0, RULES_CHAR_LIMIT).trimEnd()}\n…`
        : text;
    } catch {
      // Thử đường dẫn kế tiếp; hết danh sách mới báo lỗi.
    }
  }

  logger.warn(
    `Không đọc được file quy tắc trợ lý AI (${RULES_CANDIDATES.join(', ')}). Chat dùng quy tắc mặc định.`,
  );

  return '';
}
