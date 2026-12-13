import { describe, expect, it } from '@jest/globals';
import { contextDocumentId, resolveReportDocument, type ReportCandidate } from './ai-report';
import { stripDataLabels } from './prompt';

const d = (id: string, title: string, authorId = 'x'): ReportCandidate => ({
  id, title, authorId, status: 'APPROVED', subject: { id: 's', code: 'c', name: 'n' },
});
const docs = [d('a', 'Mẫu câu giao tiếp sơ cấp', 'me'), d('b', 'Mẫu câu giao tiếp sơ cấp 2'), d('c', 'Cây Quyết Định Và Mạng Nơ-ron')];

describe('resolveReportDocument', () => {
  it('khớp đúng tiêu đề, ưu tiên tiêu đề dài nhất', () => {
    const r = resolveReportDocument('báo lỗi Mẫu câu giao tiếp sơ cấp 2', docs, 'me');
    expect(r).toMatchObject({ kind: 'match', doc: { id: 'b' } });
  });
  it('số đứng sau mà tiêu đề không có thì không khớp', () => {
    const r = resolveReportDocument('Mẫu câu giao tiếp sơ cấp 1 bị lỗi', docs, 'me');
    expect(r.kind).toBe('similar');
  });
  it('gõ không dấu và gõ thiếu đuôi tiêu đề dài vẫn nhận khi duy nhất', () => {
    expect(resolveReportDocument('cay quyet dinh va mang no ron loi', docs, 'me')).toMatchObject({ kind: 'match', doc: { id: 'c' } });
    expect(resolveReportDocument('Cây Quyết Định Và Mạng lỗi', docs, 'me')).toMatchObject({ kind: 'match', doc: { id: 'c' } });
  });
  it('không liên quan thì none', () => {
    expect(resolveReportDocument('file bị lỗi', docs, 'me').kind).toBe('none');
  });
});

describe('contextDocumentId', () => {
  it('lấy tài liệu duy nhất của tin trả lời gần nhất, nhiều tài liệu thì null', () => {
    expect(contextDocumentId([{ role: 'assistant', documentIds: ['a'] }, { role: 'user' }])).toBe('a');
    expect(contextDocumentId([{ role: 'assistant', documentIds: ['a', 'b'] }])).toBeNull();
    expect(contextDocumentId([])).toBeNull();
  });
});

describe('stripDataLabels', () => {
  it('bỏ số mục quy tắc [2.1] nhưng giữ trích dẫn [1]', () => {
    expect(stripDataLabels('Đã xoá [2.1] rồi [1].')).toBe('Đã xoá rồi [1].');
  });
});
