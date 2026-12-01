import { SseParser } from './sse.util';

describe('SseParser', () => {
  it('bóc nhiều event trong một chunk', () => {
    const parser = new SseParser();

    const events = parser.push(
      'data: {"type":"delta","text":"Chào"}\n\ndata: {"type":"delta","text":" bạn"}\n\n',
    );

    expect(events).toEqual([
      { type: 'delta', text: 'Chào' },
      { type: 'delta', text: ' bạn' },
    ]);
  });

  it('giữ phần dư khi frame bị cắt giữa stream', () => {
    const parser = new SseParser();

    expect(parser.push('data: {"type":"del')).toEqual([]);
    expect(parser.push('ta","text":"Chào"}\n')).toEqual([]);
    expect(parser.push('\ndata: {"type":"done","messageId":"m1","citations":[]}\n\n')).toEqual([
      { type: 'delta', text: 'Chào' },
      { type: 'done', messageId: 'm1', citations: [] },
    ]);
  });

  it('bỏ qua frame hỏng và dòng không phải data', () => {
    const parser = new SseParser();

    const events = parser.push(': ping\n\ndata: not-json\n\ndata: {"type":"error"}\n\n');

    expect(events).toEqual([{ type: 'error' }]);
  });
});
