/**
 * Cắt văn bản tài liệu thành các đoạn nhỏ trước khi embed.
 *
 * Hàm thuần (không I/O, không phụ thuộc Nest) để test được bằng dữ liệu thật:
 * - giữ dấu tiếng Việt, chỉ chuẩn hoá khoảng trắng;
 * - cắt theo đoạn → câu → ký tự, nên hiếm khi chẻ đôi một câu;
 * - mỗi chunk kế tiếp lặp lại phần đuôi chunk trước (overlap) để câu hỏi nằm vắt
 *   qua ranh giới vẫn tìm thấy ngữ cảnh.
 */

/**
 * ~800 token tiếng Việt (≈4 ký tự/token). Nhỏ hơn 2048 để 6 chunk vẫn vừa context
 * của model chat và chi phí mỗi câu hỏi thấp.
 */
export const CHUNK_MAX_CHARS = 3200;

/** Phần đuôi lặp lại giữa hai chunk liền nhau. */
export const CHUNK_OVERLAP_CHARS = 400;

/** Ước lượng token: tiếng Việt ~4 ký tự/token. Chỉ dùng để cắt context, không phải bill thật. */
const CHARS_PER_TOKEN = 4;

export interface TextChunk {
  /** 0-based, duy nhất trong một tài liệu (khớp unique `documentId + chunkIndex`). */
  index: number;
  content: string;
  tokenCount: number;
}

/**
 * Chuẩn hoá text trích từ PDF/DOCX/PPTX: PDF hay chèn xuống dòng giữa câu và
 * khoảng trắng đôi, DOCX có thể có `\r\n`, ký tự NUL từ file lỗi.
 */
export function normalizeDocumentText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\u0000')
    .join('')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Cắt text thành chunk. Trả `[]` khi không còn chữ nào (file scan ảnh, file rỗng)
 * — nơi gọi phải coi đó là "không index được", không phải lỗi.
 */
export function chunkDocumentText(raw: string): TextChunk[] {
  const text = normalizeDocumentText(raw);

  if (!text) {
    return [];
  }

  const chunks: string[] = [];
  let current = '';

  for (const unit of splitIntoUnits(text)) {
    const candidate = current ? `${current}\n\n${unit}` : unit;

    if (candidate.length <= CHUNK_MAX_CHARS) {
      current = candidate;
      continue;
    }

    if (current) {
      chunks.push(current);
    }

    // Nối phần đuôi chunk trước vào chunk mới; nếu vượt giới hạn thì bỏ overlap
    // (unit đã được đảm bảo ≤ CHUNK_MAX_CHARS) để không tạo chunk quá dài.
    const tail = overlapTail(current);
    const withOverlap = tail ? `${tail}\n\n${unit}` : unit;

    current = withOverlap.length <= CHUNK_MAX_CHARS ? withOverlap : unit;
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.map((content, index) => ({
    index,
    content: content.trim(),
    tokenCount: Math.ceil(content.trim().length / CHARS_PER_TOKEN),
  }));
}

/**
 * Chia text thành đơn vị nhỏ hơn hoặc bằng CHUNK_MAX_CHARS: đoạn văn, rồi câu,
 * cuối cùng cắt cứng theo từ nếu một "câu" vẫn quá dài (bảng biểu, chuỗi không dấu câu).
 */
function splitIntoUnits(text: string): string[] {
  const units: string[] = [];

  for (const paragraph of text.split(/\n{2,}/)) {
    const trimmed = paragraph.trim();

    if (!trimmed) {
      continue;
    }

    if (trimmed.length <= CHUNK_MAX_CHARS) {
      units.push(trimmed);
      continue;
    }

    for (const sentence of trimmed.split(/(?<=[.!?…])\s+/)) {
      const sentenceText = sentence.trim();

      if (!sentenceText) {
        continue;
      }

      if (sentenceText.length <= CHUNK_MAX_CHARS) {
        units.push(sentenceText);
      } else {
        units.push(...hardSplit(sentenceText));
      }
    }
  }

  return units;
}

/** Cắt cứng nhưng ưu tiên dừng ở khoảng trắng gần giới hạn nhất để không chẻ đôi từ. */
function hardSplit(text: string): string[] {
  const pieces: string[] = [];
  let rest = text;

  while (rest.length > CHUNK_MAX_CHARS) {
    const window = rest.slice(0, CHUNK_MAX_CHARS);
    const lastSpace = window.lastIndexOf(' ');
    const cut = lastSpace > CHUNK_MAX_CHARS * 0.6 ? lastSpace : CHUNK_MAX_CHARS;

    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }

  if (rest) {
    pieces.push(rest);
  }

  return pieces;
}

/** Lấy phần đuôi của chunk trước, bắt đầu từ đầu một từ để overlap không bị rách chữ. */
function overlapTail(text: string): string {
  if (!text) {
    return '';
  }

  if (text.length <= CHUNK_OVERLAP_CHARS) {
    return text;
  }

  const slice = text.slice(-CHUNK_OVERLAP_CHARS);
  const firstSpace = slice.indexOf(' ');

  return (firstSpace === -1 ? slice : slice.slice(firstSpace + 1)).trim();
}
