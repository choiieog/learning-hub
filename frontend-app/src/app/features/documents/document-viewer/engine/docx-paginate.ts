/**
 * Phân trang cho DOCX.
 *
 * `docx-preview` chỉ tách trang khi tệp có ngắt trang; tệp xuất từ công cụ khác thường không có
 * nên cả tài liệu nằm trong một `<section>` rất dài. Ở đây ta tự tách nó thành nhiều `<section>`
 * bằng chiều cao khổ giấy, theo đúng đơn vị mà Word dùng để ngắt: từng khối (đoạn văn, bảng, ảnh)
 * và, với bảng dài, từng dòng của bảng — nên không có đoạn nào bị cắt đôi giữa hai trang.
 *
 * Nếu biết thuộc tính "dòng chảy" của từng khối (xem `docx-flow.ts`: giữ với khối sau, ngắt trang
 * trước, giữ bảng nằm cùng nhau) thì áp dụng giống Word.
 *
 * Phải gọi khi nội dung chưa bị thu phóng (CSS `zoom`) và sau khi phông chữ đã tải xong, vì
 * chiều cao đo được quyết định chỗ ngắt. Kết quả gần giống Word nhưng không tuyệt đối: thư viện
 * không có bộ máy dàn trang đầy đủ (không xử lý chú thích cuối trang, đoạn mồ côi/góa phụ…).
 */
import type { BlockFlow } from './docx-flow';

/** Chiều cao tối thiểu của vùng nội dung; nhỏ hơn thì cấu trúc lạ, bỏ qua không tách. */
const MIN_CAPACITY = 150;

interface Unit {
  el: HTMLElement;
  height: number;
  /** Có giá trị khi `el` là một dòng của bảng này (bảng bị tách qua nhiều trang). */
  table?: HTMLElement;
}

/**
 * Đưa khoảng cách dòng về đúng nghĩa của Word.
 *
 * Trong Word, "giãn dòng bội số m" nghĩa là m × chiều cao dòng tự nhiên của phông chữ (đã gồm
 * khoảng trống trên/dưới ký tự, thường 1,2–1,4 lần cỡ chữ). `docx-preview` đổi nó thành CSS
 * `line-height: m` không đơn vị, tức chỉ m × cỡ chữ — nên dòng chật hơn Word khoảng 20–35% và một
 * trang chứa nhiều dòng hơn hẳn. Ở đây đo chiều cao dòng tự nhiên của từng phông chữ trong trình
 * duyệt rồi nhân vào hệ số m của từng phần tử.
 *
 * Bỏ qua giãn dòng đặt cố định bằng đơn vị (vd. `12pt`, nghĩa là "chính xác") và các phần tử con
 * thừa hưởng giá trị đó. Phải gọi sau khi phông chữ đã tải xong và trước `paginateDocx`.
 */
export function matchWordLineHeights(container: HTMLElement): void {
  const sections = Array.from(container.querySelectorAll<HTMLElement>('section.docx'));

  if (!sections.length) {
    return;
  }

  const probe = document.createElement('div');
  probe.textContent = 'Mg';
  probe.style.cssText =
    'position:absolute;visibility:hidden;white-space:nowrap;line-height:normal;margin:0;padding:0;border:0;top:0;left:0;';
  sections[0].appendChild(probe);

  const naturals = new Map<string, number>();
  const naturalRatio = (style: CSSStyleDeclaration): number => {
    const key = `${style.fontFamily}|${style.fontSize}|${style.fontWeight}|${style.fontStyle}`;
    let ratio = naturals.get(key);

    if (ratio === undefined) {
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontSize = style.fontSize;
      probe.style.fontWeight = style.fontWeight;
      probe.style.fontStyle = style.fontStyle;
      const size = Number.parseFloat(style.fontSize);
      ratio = size > 0 ? probe.getBoundingClientRect().height / size : 1;
      naturals.set(key, ratio);
    }

    return ratio;
  };

  // Đọc hết rồi mới ghi để việc đổi kiểu không làm số đo của phần tử sau bị lệch.
  const skipped = new Set<Element>();
  const updates: Array<[HTMLElement, number]> = [];

  sections.forEach((section) =>
    section.querySelectorAll<HTMLElement>('*').forEach((el) => {
      if (el === probe) {
        return;
      }

      const inline = el.style.lineHeight.trim();
      const exact = inline !== '' && !/^[\d.]+$/.test(inline);

      if (exact || (el.parentElement && skipped.has(el.parentElement))) {
        skipped.add(el);
        return;
      }

      const style = getComputedStyle(el);
      const size = Number.parseFloat(style.fontSize);
      const lineHeight = Number.parseFloat(style.lineHeight);

      // `normal` (NaN) đã là chiều cao tự nhiên nên không cần chỉnh.
      if (!(size > 0) || !(lineHeight > 0)) {
        return;
      }

      const multiple = lineHeight / size;

      if (multiple < 0.8 || multiple > 3) {
        skipped.add(el);
        return;
      }

      updates.push([el, multiple * naturalRatio(style)]);
    }),
  );

  updates.forEach(([el, ratio]) => {
    el.style.lineHeight = ratio.toFixed(3);
  });
  probe.remove();
}

/**
 * Chiều cao khổ giấy theo px. `docx-preview` ghi kích thước trang bằng đơn vị `pt`
 * (vd. `min-height: 841.9pt`), nên không được đọc từ `style.minHeight` rồi coi là px —
 * phải lấy giá trị đã quy đổi mà trình duyệt tính ra. Không có thì ước theo tỉ lệ giấy A4.
 */
export function pageHeightOf(section: HTMLElement): number {
  const computed = Number.parseFloat(getComputedStyle(section).minHeight);

  if (computed > 200) {
    return computed;
  }

  return Math.round((section.offsetWidth || 1) * 1.414);
}

export function paginateDocx(container: HTMLElement, flows: BlockFlow[] | null = null): void {
  const sections = Array.from(container.querySelectorAll<HTMLElement>('section.docx'));
  const counts = sections.map((section) => childByTag(section, 'ARTICLE')?.children.length ?? 0);
  const total = counts.reduce((sum, count) => sum + count, 0);

  // Các khối trong XML ứng với các phần tử con của `<article>` theo thứ tự. Nếu số lượng không khớp
  // (thư viện bỏ/gộp/thêm phần tử) thì không biết khối nào là khối nào, nên bỏ hẳn gợi ý.
  const usable = flows && flows.length === total ? flows : null;

  let offset = 0;
  sections.forEach((section, index) => {
    paginateSection(section, usable?.slice(offset, offset + counts[index]) ?? null);
    offset += counts[index];
  });
}

function paginateSection(section: HTMLElement, flows: BlockFlow[] | null): void {
  const article = childByTag(section, 'ARTICLE');

  if (!article) {
    return;
  }

  const pageHeight = pageHeightOf(section);

  if (section.offsetHeight <= pageHeight * 1.05) {
    return;
  }

  const header = childByTag(section, 'HEADER');
  const footer = childByTag(section, 'FOOTER');
  const style = getComputedStyle(section);
  const capacity =
    pageHeight -
    px(style.paddingTop) -
    px(style.paddingBottom) -
    outerHeight(header) -
    outerHeight(footer);

  if (capacity < MIN_CAPACITY) {
    return;
  }

  const pages = pack(article, capacity, flows);

  if (pages.length < 2) {
    return;
  }

  // Tạo các trang sau bằng cách nhân bản "vỏ" của trang đầu (kích thước, lề, đầu/chân trang).
  const articles: HTMLElement[] = [article];
  let previous: HTMLElement = section;

  for (let index = 1; index < pages.length; index++) {
    const page = section.cloneNode(false) as HTMLElement;
    page.removeAttribute('id');
    const pageArticle = article.cloneNode(false) as HTMLElement;
    pageArticle.removeAttribute('id');

    const parts: Node[] = [];
    if (header) parts.push(header.cloneNode(true));
    parts.push(pageArticle);
    if (footer) parts.push(footer.cloneNode(true));
    page.append(...parts);

    previous.after(page);
    previous = page;
    articles.push(pageArticle);
  }

  article.replaceChildren();
  pages.forEach((units, index) => fill(articles[index], units));
}

interface Block {
  el: HTMLElement;
  height: number;
  rows: Array<{ el: HTMLElement; height: number }>;
  flow: BlockFlow | null;
}

/** Xếp các khối (và dòng bảng) vào từng trang theo thứ tự, mỗi trang tối đa `capacity` px. */
function pack(article: HTMLElement, capacity: number, flows: BlockFlow[] | null): Unit[][] {
  // Đo hết trước khi di chuyển bất cứ thứ gì để số đo không bị ảnh hưởng.
  const blocks: Block[] = (Array.from(article.children) as HTMLElement[]).map((el, index) => ({
    el,
    height: outerHeight(el),
    rows: el.tagName === 'TABLE' ? tableRows(el).map((row) => ({ el: row, height: outerHeight(row) })) : [],
    flow: flows?.[index] ?? null,
  }));

  const pages: Unit[][] = [[]];
  let used = 0;

  const newPage = (): void => {
    if (pages[pages.length - 1].length) {
      pages.push([]);
      used = 0;
    }
  };

  const push = (unit: Unit): void => {
    if (used + unit.height > capacity) {
      newPage();
    }

    pages[pages.length - 1].push(unit);
    used += unit.height;
  };

  const place = (block: Block): void => {
    if (block.rows.length > 1 && used + block.height > capacity) {
      // Bảng "giữ nằm cùng nhau" mà vừa một trang thì dời nguyên cả bảng sang trang sau, như Word.
      if (block.flow?.keepTogether && block.height <= capacity) {
        newPage();
        push({ el: block.el, height: block.height });
        return;
      }

      // Còn lại, giống Word: không vừa chỗ còn lại thì tách theo dòng thay vì đẩy cả bảng đi.
      block.rows.forEach((row) => push({ el: row.el, height: row.height, table: block.el }));
      return;
    }

    push({ el: block.el, height: block.height });
  };

  // Phần của khối phải nằm cùng trang với khối sau: bảng tách được thì chỉ cần dòng đầu.
  const chainHeight = (block: Block): number =>
    block.rows.length > 1 && !block.flow?.keepTogether ? block.rows[0].height : block.height;

  let group: Block[] = [];

  const flush = (): void => {
    // Chuỗi "giữ với khối sau": nếu cả chuỗi vừa một trang mà không vừa chỗ còn lại thì sang trang mới.
    if (group.length > 1) {
      const needed = group.reduce((sum, block) => sum + chainHeight(block), 0);

      if (needed <= capacity && used + needed > capacity) {
        newPage();
      }
    }

    group.forEach(place);
    group = [];
  };

  for (const block of blocks) {
    if (block.flow?.pageBreakBefore) {
      flush();
      newPage();
    }

    group.push(block);

    if (!block.flow?.keepNext) {
      flush();
    }
  }

  flush();

  // Bỏ các trang chỉ toàn đoạn trống (thường là đoạn đệm cuối bảng bị đẩy sang trang mới).
  const withContent = pages.filter((units) => units.some((unit) => unit.table || !isBlank(unit.el)));
  return withContent.length ? withContent : pages;
}

function isBlank(el: HTMLElement): boolean {
  return !el.textContent?.trim() && !el.querySelector('img, svg, canvas, table, object, video');
}

function fill(article: HTMLElement, units: Unit[]): void {
  let chunkSource: HTMLElement | null = null;
  let holder: HTMLElement | null = null;

  for (const unit of units) {
    if (!unit.table) {
      chunkSource = null;
      article.appendChild(unit.el);
      continue;
    }

    if (chunkSource !== unit.table || !holder) {
      const created = createTableChunk(unit.table, unit.el);
      article.appendChild(created.table);
      chunkSource = unit.table;
      holder = created.holder;
    }

    holder.appendChild(unit.el);
  }
}

/** Bản sao rỗng của bảng gốc (giữ kiểu, `colgroup`, `tbody`) để chứa các dòng của một trang. */
function createTableChunk(source: HTMLElement, firstRow: HTMLElement): { table: HTMLElement; holder: HTMLElement } {
  const table = source.cloneNode(false) as HTMLElement;
  table.removeAttribute('id');

  Array.from(source.children)
    .filter((child) => child.tagName === 'COLGROUP')
    .forEach((col) => table.appendChild(col.cloneNode(true)));

  const inBody = firstRow.parentElement && firstRow.parentElement !== source;
  const holder = inBody ? (firstRow.parentElement!.cloneNode(false) as HTMLElement) : table;

  if (holder !== table) {
    table.appendChild(holder);
  }

  return { table, holder };
}

function tableRows(table: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];

  Array.from(table.children).forEach((child) => {
    if (child.tagName === 'TR') {
      rows.push(child as HTMLElement);
    } else if (['TBODY', 'THEAD', 'TFOOT'].includes(child.tagName)) {
      rows.push(...(Array.from(child.children).filter((row) => row.tagName === 'TR') as HTMLElement[]));
    }
  });

  return rows;
}

function childByTag(parent: HTMLElement, tag: string): HTMLElement | null {
  return (Array.from(parent.children).find((child) => child.tagName === tag) as HTMLElement | undefined) ?? null;
}

function outerHeight(el: HTMLElement | null): number {
  if (!el) {
    return 0;
  }

  const style = getComputedStyle(el);
  return el.getBoundingClientRect().height + px(style.marginTop) + px(style.marginBottom);
}

function px(value: string): number {
  return Number.parseFloat(value) || 0;
}
