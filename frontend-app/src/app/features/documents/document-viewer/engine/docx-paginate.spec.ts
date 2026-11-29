import { vi } from 'vitest';
import { matchWordLineHeights, paginateDocx } from './docx-paginate';

/** jsdom không có layout: giả lập kích thước cho từng phần tử. */
function size(el: HTMLElement, height: number, width = 800): HTMLElement {
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: height });
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: width });
  el.getBoundingClientRect = () => ({ height, width, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }) as DOMRect;
  return el;
}

function paragraph(height: number, text = 'Nội dung'): HTMLElement {
  const p = document.createElement('p');
  p.textContent = text;
  return size(p, height);
}

/** Trang cao 1000px, lề trên/dưới 50px => vùng nội dung 900px. */
function build(blocks: HTMLElement[], totalHeight: number) {
  const container = document.createElement('div');
  const section = document.createElement('section');
  section.className = 'docx';
  section.style.minHeight = '1000px';
  section.style.padding = '50px 40px';
  const article = document.createElement('article');
  article.append(...blocks);
  section.appendChild(article);
  container.appendChild(section);
  size(section, totalHeight);
  return container;
}

const pagesOf = (container: HTMLElement) => Array.from(container.querySelectorAll('section.docx'));

describe('paginateDocx', () => {
  it('splits a long section into pages at block boundaries', () => {
    // 5 đoạn x 400px, mỗi trang chứa được 2 đoạn (800 <= 900) => 3 trang: 2 + 2 + 1.
    const container = build([1, 2, 3, 4, 5].map(() => paragraph(400)), 2000);

    paginateDocx(container);

    expect(pagesOf(container).map((page) => page.querySelectorAll('p').length)).toEqual([2, 2, 1]);
  });

  it('splits a table that does not fit by rows and keeps its colgroup', () => {
    const table = size(document.createElement('table'), 1200);
    table.innerHTML = '<colgroup><col></colgroup>';
    for (let i = 0; i < 4; i++) {
      table.appendChild(size(document.createElement('tr'), 300));
    }

    // Đoạn 200px + bảng 1200px: trang 1 nhận 2 dòng đầu (200+600=800), 2 dòng sau sang trang 2.
    const container = build([paragraph(200), table], 1400);

    paginateDocx(container);

    const pages = pagesOf(container);
    expect(pages).toHaveLength(2);
    expect(pages.map((page) => page.querySelectorAll('tr').length)).toEqual([2, 2]);
    pages.forEach((page) => expect(page.querySelector('table > colgroup')).not.toBeNull());
  });

  it('drops pages that would contain nothing but empty paragraphs', () => {
    // Đoạn rỗng 900px chiếm trọn một trang nếu không bị loại: 2 trang có chữ + 1 trang trắng.
    const container = build([paragraph(450), paragraph(450), paragraph(900, ''), paragraph(400)], 2200);

    paginateDocx(container);

    const pages = pagesOf(container);
    expect(pages).toHaveLength(2);
    pages.forEach((page) => expect(page.textContent?.trim()).not.toBe(''));
  });

  it('leaves a section that already fits on one page untouched', () => {
    const container = build([paragraph(300), paragraph(300)], 900);

    paginateDocx(container);

    expect(pagesOf(container)).toHaveLength(1);
  });

  it('ignores a section without an article', () => {
    const container = document.createElement('div');
    const section = size(document.createElement('section'), 3000);
    section.className = 'docx';
    container.appendChild(section);

    paginateDocx(container);

    expect(pagesOf(container)).toHaveLength(1);
  });
});

describe('matchWordLineHeights', () => {
  afterEach(() => vi.restoreAllMocks());

  function setup(inlineLineHeight: string) {
    const container = document.createElement('div');
    const section = document.createElement('section');
    section.className = 'docx';
    const p = document.createElement('p');
    p.style.lineHeight = inlineLineHeight;
    section.appendChild(p);
    container.appendChild(section);

    // jsdom không có layout: font 16px, giãn dòng 1,1 (= 17,6px), chiều cao dòng tự nhiên 22px (1,375).
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      fontSize: '16px',
      lineHeight: '17.6px',
      fontFamily: 'Segoe UI',
      fontWeight: '400',
      fontStyle: 'normal',
    } as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 22 } as DOMRect);

    return p;
  }

  it('multiplies the Word "multiple" by the natural line height of the font', () => {
    const p = setup('1.1');

    matchWordLineHeights(p.closest('section')!.parentElement as HTMLElement);

    // 1,1 x 1,375 = 1,5125
    expect(Number.parseFloat(p.style.lineHeight)).toBeCloseTo(1.513, 2);
  });

  it('keeps an exact line height given in a unit', () => {
    const p = setup('12pt');

    matchWordLineHeights(p.closest('section')!.parentElement as HTMLElement);

    expect(p.style.lineHeight).toBe('12pt');
  });
});

describe('paginateDocx with Word flow flags', () => {
  const none = { keepNext: false, pageBreakBefore: false, keepTogether: false };

  function table(rowHeight: number, rows: number): HTMLElement {
    const t = size(document.createElement('table'), rowHeight * rows);
    for (let i = 0; i < rows; i++) {
      const tr = size(document.createElement('tr'), rowHeight);
      tr.textContent = `dòng ${i + 1}`;
      t.appendChild(tr);
    }
    return t;
  }

  it('moves a keep-together table that fits on one page whole to the next page', () => {
    // Đoạn 500px + bảng 4 dòng x 150px = 600px: không vừa chỗ còn lại (400px) nhưng vừa một trang (900px).
    const container = build([paragraph(500), table(150, 4)], 1100);

    paginateDocx(container, [none, { ...none, keepTogether: true }]);

    expect(pagesOf(container).map((page) => page.querySelectorAll('tr').length)).toEqual([0, 4]);
  });

  it('splits the same table by rows when it is not marked keep-together', () => {
    const container = build([paragraph(500), table(150, 4)], 1100);

    paginateDocx(container, [none, none]);

    // 500 + 2 dòng (300) = 800 trên trang 1, 2 dòng còn lại sang trang 2.
    expect(pagesOf(container).map((page) => page.querySelectorAll('tr').length)).toEqual([2, 2]);
  });

  it('keeps a block with the following one when it is marked keep-with-next', () => {
    // A 500, B 300 (giữ với C), C 300: B+C = 600 không vừa chỗ còn lại (400) => cả hai sang trang 2.
    const container = build([paragraph(500, 'A'), paragraph(300, 'B'), paragraph(300, 'C')], 1100);

    paginateDocx(container, [none, { ...none, keepNext: true }, none]);

    expect(pagesOf(container).map((page) => page.textContent)).toEqual(['A', 'BC']);
  });

  it('starts a new page before a block marked page-break-before', () => {
    const container = build([paragraph(100, 'A'), paragraph(100, 'B')], 1500);

    paginateDocx(container, [none, { ...none, pageBreakBefore: true }]);

    expect(pagesOf(container).map((page) => page.textContent)).toEqual(['A', 'B']);
  });

  it('ignores flags whose count does not match the rendered blocks', () => {
    const container = build([paragraph(500, 'A'), paragraph(300, 'B'), paragraph(300, 'C')], 1100);

    // 2 cờ cho 3 khối: không biết khối nào là khối nào nên bỏ hết, chia theo chiều cao như thường.
    paginateDocx(container, [{ ...none, pageBreakBefore: true }, none]);

    expect(pagesOf(container).map((page) => page.textContent)).toEqual(['AB', 'C']);
  });
});
