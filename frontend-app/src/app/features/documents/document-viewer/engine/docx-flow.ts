/**
 * Đọc các thuộc tính "dòng chảy" của từng khối ở cấp cao nhất trong `word/document.xml`
 * (đoạn văn và bảng): giữ với khối sau, ngắt trang trước, giữ bảng nằm cùng nhau.
 *
 * `docx-preview` bỏ qua các thuộc tính này, nhưng Word dùng chúng để quyết định chỗ ngắt trang —
 * ví dụ bảng có `keepNext` ở mọi dòng sẽ được đẩy nguyên cả bảng sang trang sau thay vì bị tách.
 * Dùng chúng khi tự chia trang thì kết quả mới khớp Word.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

export interface BlockFlow {
  /** Khối này phải cùng trang với khối đứng ngay sau nó. */
  keepNext: boolean;
  /** Luôn bắt đầu trên trang mới. */
  pageBreakBefore: boolean;
  /** Bảng nhiều dòng mà mọi dòng (trừ dòng cuối) đều giữ với dòng sau: không tách bảng nếu còn vừa một trang. */
  keepTogether: boolean;
}

interface StyleFlow {
  basedOn: string | null;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
}

interface Styles {
  byId: Map<string, StyleFlow>;
  defaultId: string | null;
}

/** Trả về `null` nếu không đọc được (tệp lạ, XML hỏng): khi đó chia trang không dùng gợi ý nào. */
export async function readDocxFlow(buffer: ArrayBuffer): Promise<BlockFlow[] | null> {
  try {
    // `jszip` đã là phụ thuộc của docx-preview; nạp động để không làm nặng bundle các trang khác.
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buffer);
    const documentXml = await zip.file('word/document.xml')?.async('string');

    if (!documentXml) {
      return null;
    }

    const stylesXml = (await zip.file('word/styles.xml')?.async('string')) ?? null;
    return parseBodyFlow(documentXml, stylesXml);
  } catch {
    return null;
  }
}

export function parseBodyFlow(documentXml: string, stylesXml: string | null): BlockFlow[] | null {
  const document = parseXml(documentXml);
  const body = document?.getElementsByTagNameNS(W, 'body')[0];

  if (!body) {
    return null;
  }

  const styles = stylesXml ? parseStyles(parseXml(stylesXml)) : { byId: new Map(), defaultId: null };
  const flows: BlockFlow[] = [];

  for (const child of Array.from(body.children)) {
    if (child.namespaceURI !== W) {
      continue;
    }

    if (child.localName === 'p') {
      flows.push(paragraphFlow(child, styles));
    } else if (child.localName === 'tbl') {
      flows.push(tableFlow(child, styles));
    }
  }

  return flows;
}

function paragraphFlow(paragraph: Element, styles: Styles): BlockFlow {
  const props = child(paragraph, 'pPr');
  const styleId = attr(child(props, 'pStyle'), 'val') ?? styles.defaultId;

  return {
    keepNext: flag(props, 'keepNext') ?? inherited(styles, styleId, 'keepNext') ?? false,
    pageBreakBefore: flag(props, 'pageBreakBefore') ?? inherited(styles, styleId, 'pageBreakBefore') ?? false,
    keepTogether: false,
  };
}

function tableFlow(table: Element, styles: Styles): BlockFlow {
  const rows = Array.from(table.children).filter((el) => el.namespaceURI === W && el.localName === 'tr');
  const keeps = rows.map((row) =>
    Array.from(row.getElementsByTagNameNS(W, 'p')).some((p) => paragraphFlow(p, styles).keepNext),
  );

  return {
    // Dòng cuối giữ với khối đứng sau bảng.
    keepNext: keeps.length > 0 && keeps[keeps.length - 1],
    pageBreakBefore: false,
    keepTogether: rows.length > 1 && keeps.slice(0, -1).every(Boolean),
  };
}

function parseStyles(document: Document | null): Styles {
  const styles: Styles = { byId: new Map(), defaultId: null };

  if (!document) {
    return styles;
  }

  for (const style of Array.from(document.getElementsByTagNameNS(W, 'style'))) {
    if (attr(style, 'type') !== 'paragraph') {
      continue;
    }

    const id = attr(style, 'styleId');

    if (!id) {
      continue;
    }

    const props = child(style, 'pPr');
    styles.byId.set(id, {
      basedOn: attr(child(style, 'basedOn'), 'val'),
      keepNext: flag(props, 'keepNext'),
      pageBreakBefore: flag(props, 'pageBreakBefore'),
    });

    if (attr(style, 'default') === '1' || attr(style, 'default') === 'true') {
      styles.defaultId = id;
    }
  }

  return styles;
}

/** Giá trị thừa hưởng theo chuỗi `basedOn` (có chặn vòng lặp). */
function inherited(styles: Styles, id: string | null, key: 'keepNext' | 'pageBreakBefore'): boolean | undefined {
  const seen = new Set<string>();

  while (id && !seen.has(id)) {
    seen.add(id);
    const style = styles.byId.get(id);

    if (!style) {
      return undefined;
    }

    if (style[key] !== undefined) {
      return style[key];
    }

    id = style.basedOn;
  }

  return undefined;
}

/** `<w:keepNext/>` là bật; `w:val` bằng 0/false/off là tắt; không có phần tử thì chưa quy định. */
function flag(parent: Element | null, name: string): boolean | undefined {
  const el = child(parent, name);

  if (!el) {
    return undefined;
  }

  const value = attr(el, 'val');
  return !(value === '0' || value === 'false' || value === 'off');
}

function child(parent: Element | null, name: string): Element | null {
  return Array.from(parent?.children ?? []).find((el) => el.namespaceURI === W && el.localName === name) ?? null;
}

function attr(el: Element | null, name: string): string | null {
  return el ? (el.getAttributeNS(W, name) ?? el.getAttribute(`w:${name}`)) : null;
}

function parseXml(xml: string): Document | null {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  return document.getElementsByTagName('parsererror').length ? null : document;
}
