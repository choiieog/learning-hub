import {
  CHUNK_MAX_CHARS,
  chunkDocumentText,
  normalizeDocumentText,
} from './chunking';

describe('normalizeDocumentText', () => {
  it('gộp khoảng trắng thừa và bỏ dòng trống liên tiếp', () => {
    expect(normalizeDocumentText('  Giải   tích\r\n\r\n\r\n2\u00a0  ')).toBe(
      'Giải tích\n\n2',
    );
  });
});

describe('chunkDocumentText', () => {
  it('trả về rỗng khi không có chữ (file scan ảnh)', () => {
    expect(chunkDocumentText('   \n\n \t ')).toEqual([]);
  });

  it('giữ nguyên một đoạn ngắn trong đúng một chunk', () => {
    const chunks = chunkDocumentText('Đề cương Giải tích 2 gồm 5 chương.');

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      index: 0,
      content: 'Đề cương Giải tích 2 gồm 5 chương.',
    });
    expect(chunks[0].tokenCount).toBeGreaterThan(0);
  });

  it('cắt tài liệu dài thành nhiều chunk, không chunk nào quá giới hạn và không mất câu', () => {
    const sentences = Array.from(
      { length: 300 },
      (_, index) =>
        `Câu số ${index} giải thích đạo hàm riêng và tích phân bội trong giải tích.`,
    );
    const chunks = chunkDocumentText(sentences.join('\n\n'));

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.index)).toEqual(
      chunks.map((_, index) => index),
    );

    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
      expect(chunk.content.trim()).not.toBe('');
    }

    const joined = chunks.map((chunk) => chunk.content).join('\n');
    for (const sentence of sentences) {
      expect(joined).toContain(sentence);
    }
  });

  it('lặp lại phần đuôi chunk trước ở chunk kế tiếp (overlap)', () => {
    const paragraph = 'Nội dung ôn tập '.repeat(30).trim();
    const chunks = chunkDocumentText(
      Array.from({ length: 12 }, () => paragraph).join('\n\n'),
    );

    expect(chunks.length).toBeGreaterThan(1);

    const tail = chunks[0].content.slice(-120);
    expect(chunks[1].content).toContain(tail);
  });

  it('cắt cứng đoạn không có dấu câu thành các chunk đúng giới hạn', () => {
    const chunks = chunkDocumentText('từ '.repeat(4000).trim());

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
    }
  });
});
