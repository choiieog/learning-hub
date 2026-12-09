import { Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

/**
 * Trích plain text từ file tài liệu đã lưu, phục vụ index cho trợ lý AI.
 *
 * Caller truyền `readBytes` của `StorageService` để đọc đúng nơi lưu đang bật
 * (`local` hoặc `cloudinary`); không truyền thì đọc đĩa như trước.
 *
 * File scan ảnh (PDF không có text layer) trả `null`: không index được, nhưng tài liệu
 * vẫn duyệt bình thường và vẫn tìm thấy qua title/description.
 */

const logger = new Logger('DocumentText');

/** Chặn tài liệu quá lớn làm phình DB và tốn tiền embedding (20MB PDF có thể ~1M ký tự). */
const MAX_TEXT_CHARS = 400_000;

export interface TextSourceFile {
  publicId: string | null;
  name: string;
  mimeType: string;
}

/** Đọc nội dung file theo `publicId`; mặc định đọc đĩa của driver `local`. */
export type ReadBytes = (publicId: string) => Promise<Buffer>;

/**
 * Ghép text của mọi file trong một tài liệu. File lỗi bị bỏ qua để file còn lại vẫn dùng được.
 * `null` = không file nào có text (PDF scan, file hỏng).
 */
export async function collectDocumentText(
  files: TextSourceFile[],
  readBytes: ReadBytes = readFromLocalDisk,
): Promise<string | null> {
  const parts: string[] = [];

  for (const file of files) {
    const text = await extractDocumentText(file, readBytes);

    if (text) {
      parts.push(text);
    }
  }

  return parts.length > 0 ? parts.join('\n\n') : null;
}

/** Kết quả trích text; `null` = không có text dùng được. */
export async function extractDocumentText(
  file: TextSourceFile,
  readBytes: ReadBytes = readFromLocalDisk,
): Promise<string | null> {
  if (!file.publicId) {
    return null;
  }

  const extension = fileExtension(file);

  if (!['pdf', 'docx', 'pptx'].includes(extension)) {
    return null;
  }

  let buffer: Buffer;

  try {
    buffer = await readBytes(file.publicId);
  } catch (error) {
    logger.warn(`Không đọc được file ${file.publicId}: ${errorMessage(error)}`);
    return null;
  }

  try {
    const text =
      extension === 'pdf'
        ? await extractPdf(buffer)
        : extension === 'docx'
          ? await extractDocx(buffer)
          : await extractPptx(buffer);
    const trimmed = (text ?? '').split('\u0000').join('').trim();

    if (!trimmed) {
      logger.warn(`File ${file.publicId} không có text layer (có thể là ảnh scan).`);
      return null;
    }

    return trimmed.length > MAX_TEXT_CHARS
      ? trimmed.slice(0, MAX_TEXT_CHARS)
      : trimmed;
  } catch (error) {
    // File hỏng/định dạng lạ: bỏ qua file này, không làm hỏng luồng duyệt tài liệu.
    logger.warn(`Không trích được text từ ${file.publicId}: ${errorMessage(error)}`);
    return null;
  }
}

/** Lấy đuôi file từ tên gốc; `publicId` cũng có đuôi nhưng tên gốc dễ đọc hơn khi log. */
function fileExtension(file: TextSourceFile): string {
  const name = file.name || file.publicId || '';

  return name.split('.').pop()?.toLowerCase() ?? '';
}

/**
 * `publicId` đến từ DB nhưng vẫn phải kiểm tra: không cho đường dẫn thoát khỏi
 * UPLOAD_DIR (cùng quy tắc với `LocalStorageDriver`).
 */
async function readFromLocalDisk(publicId: string): Promise<Buffer> {
  const root = resolve(process.env.UPLOAD_DIR ?? './uploads');
  const target = resolve(root, publicId);

  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error(`Đường dẫn file không hợp lệ: ${publicId}`);
  }

  return readFile(target);
}

async function extractPdf(buffer: Buffer): Promise<string> {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: buffer });

  try {
    const result = await parser.getText();

    // pdf-parse chèn dòng phân trang "-- 1 of 3 --" vào text; không phải nội dung tài liệu.
    return result.text.replace(/^-- \d+ of \d+ --$/gm, '');
  } finally {
    await parser.destroy();
  }
}

async function extractDocx(buffer: Buffer): Promise<string> {
  const mammoth = await import('mammoth');
  const { value } = await mammoth.extractRawText({ buffer });

  return value;
}

/**
 * PPTX là ZIP chứa `ppt/slides/slideN.xml`; text nằm trong thẻ `<a:t>`.
 * Không dùng thư viện render slide vì chỉ cần chữ để embed.
 */
async function extractPptx(buffer: Buffer): Promise<string> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((left, right) => slideNumber(left) - slideNumber(right));

  const slides: string[] = [];

  for (const name of slideNames) {
    const xml = await zip.files[name].async('string');
    const matches = xml.match(/<a:t>[\s\S]*?<\/a:t>/g) ?? [];
    const text = matches
      .map((match) => decodeXmlEntities(match.replace(/<\/?a:t>/g, '')))
      .join(' ')
      .trim();

    if (text) {
      slides.push(text);
    }
  }

  return slides.join('\n\n');
}

function slideNumber(name: string): number {
  return Number(/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0);
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
