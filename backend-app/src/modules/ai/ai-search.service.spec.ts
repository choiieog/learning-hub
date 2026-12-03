import { dedupeSearchHits } from './ai-search.service';

type Row = Parameters<typeof dedupeSearchHits>[0][number];

function row(overrides: Partial<Row>): Row {
  return {
    documentId: 'doc-1',
    content: 'Nội dung đoạn trích',
    distance: 0.2,
    title: 'Đề cương',
    ratingAvg: 4.5,
    status: 'APPROVED',
    subjectId: 'subject-1',
    subjectCode: 'INT2204',
    subjectName: 'Giải tích 2',
    ...overrides,
  };
}

describe('dedupeSearchHits', () => {
  it('giữ chunk gần nhất của mỗi tài liệu và sắp theo điểm giảm dần', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: 0.4, content: 'chunk xa' }),
        row({ documentId: 'doc-1', distance: 0.1, content: 'chunk gần' }),
        row({ documentId: 'doc-2', distance: 0.2, content: 'tài liệu 2' }),
      ],
      5,
    );

    expect(hits).toHaveLength(2);
    expect(hits[0].documentId).toBe('doc-1');
    // distance 0.1 → score 0.9
    expect(hits[0].score).toBe(0.9);
    expect(hits[0].snippet).toBe('chunk gần');
    expect(hits[0].context).toBe('chunk gần');
    expect(hits[0].documentStatus).toBe('APPROVED');
    expect(hits[1].documentId).toBe('doc-2');
  });

  it('cắt đúng số tài liệu yêu cầu', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: 0.1 }),
        row({ documentId: 'doc-2', distance: 0.2 }),
        row({ documentId: 'doc-3', distance: 0.3 }),
      ],
      2,
    );

    expect(hits.map((hit) => hit.documentId)).toEqual(['doc-1', 'doc-2']);
  });

  it('bỏ qua distance không hợp lệ và luôn trả ít nhất 1 tài liệu khi limit <= 0', () => {
    const hits = dedupeSearchHits(
      [
        row({ documentId: 'doc-1', distance: Number.NaN }),
        row({ documentId: 'doc-2', distance: 0.3 }),
      ],
      0,
    );

    expect(hits).toHaveLength(1);
    expect(hits[0].documentId).toBe('doc-2');
  });

  it('giữ trạng thái PENDING để admin mở đúng trang duyệt', () => {
    const [hit] = dedupeSearchHits([row({ status: 'PENDING' })], 1);

    expect(hit.documentStatus).toBe('PENDING');
  });

  it('rút gọn snippet dài và bỏ xuống dòng', () => {
    const [hit] = dedupeSearchHits(
      [row({ content: `${'dòng một\n'.repeat(80)}` })],
      1,
    );

    expect(hit.snippet).not.toContain('\n');
    expect(hit.snippet.length).toBeLessThanOrEqual(241);
    expect(hit.snippet.endsWith('…')).toBe(true);
  });
});
