import { pageHeightOf } from './docx-paginate';

const THUMB_WIDTH = 132;

/**
 * Một "trang" của nội dung đã dựng sẵn. Thường là cả một phần tử (slide PPTX, trang DOCX có
 * ngắt trang thật), nhưng với DOCX không có ngắt trang thì một phần tử dài được chia thành nhiều
 * lát theo chiều cao khổ giấy: cùng `element`, khác `offset`.
 * Kích thước đo một lần khi chưa thu phóng để các phép tính sau không bị lệch theo zoom.
 */
export interface PageRef {
  element: HTMLElement;
  /** Khoảng cách (px, theo kích thước gốc) từ đỉnh `element` tới đầu trang này. */
  offset: number;
  width: number;
  /** Chiều cao của trang này. */
  height: number;
  /** Chiều cao gốc của cả `element`. */
  total: number;
}

/** Mỗi phần tử là đúng một trang. */
export function wholePages(elements: HTMLElement[]): PageRef[] {
  return elements.map((element) => {
    const width = element.offsetWidth || 1;
    const height = element.offsetHeight || Math.round((width * 9) / 16);
    return { element, offset: 0, width, height, total: height };
  });
}

/**
 * DOCX: `docx-preview` chỉ tách trang khi tệp có ngắt trang (Word lưu sẵn, hoặc ngắt trang thủ
 * công). Tệp xuất từ công cụ khác thường không có nên cả tài liệu thành một trang rất dài.
 * Khi đó chia ước tính theo chiều cao khổ giấy để vẫn có danh sách trang; vị trí ngắt có thể
 * lệch đôi chút so với khi in thật vì thư viện không tự tính lại bố cục như Word.
 */
export function pageRefsForSection(section: HTMLElement): PageRef[] {
  const width = section.offsetWidth || 1;
  const total = section.offsetHeight || 1;
  const pageHeight = pageHeightOf(section);

  if (total <= pageHeight * 1.15) {
    return [{ element: section, offset: 0, width, height: total, total }];
  }

  // Vạch mờ đánh dấu chỗ ngắt trang ước tính, lặp lại theo chiều cao khổ giấy.
  section.style.backgroundImage =
    'linear-gradient(to bottom, transparent calc(100% - 1px), rgba(31, 122, 128, 0.22) 100%)';
  section.style.backgroundSize = `100% ${pageHeight}px`;
  section.style.backgroundRepeat = 'repeat-y';

  const count = Math.ceil(total / pageHeight);
  return Array.from({ length: count }, (_, index) => ({
    element: section,
    offset: index * pageHeight,
    width,
    height: pageHeight,
    total,
  }));
}

/**
 * Điều hướng theo trang cho nội dung đã dựng sẵn thành các phần tử DOM (trang DOCX, slide PPTX).
 *
 * Giống `PdfPages` ở phần giao diện — cột ảnh thu nhỏ, chuyển trang, theo dõi trang đang đọc —
 * nhưng ảnh thu nhỏ là bản sao thu nhỏ bằng CSS của chính trang đó (không cần canvas), và chỉ
 * được tạo khi ảnh sắp lọt vào khung nhìn của cột bên.
 */
export class ElementPages {
  private current = -1;
  private frame = 0;
  private observer: IntersectionObserver | null = null;

  private readonly scroll: HTMLElement;
  private readonly thumbs: HTMLElement | null;
  private readonly pages: PageRef[];
  private readonly onPageChange: (page: number) => void;

  private readonly handleScroll = (): void => {
    if (this.frame) {
      return;
    }

    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.syncCurrentPage();
    });
  };

  constructor(
    scroll: HTMLElement,
    thumbs: HTMLElement | null,
    pages: PageRef[],
    onPageChange: (page: number) => void,
  ) {
    this.scroll = scroll;
    this.thumbs = thumbs;
    this.pages = pages;
    this.onPageChange = onPageChange;

    this.scroll.addEventListener('scroll', this.handleScroll, { passive: true });
    this.buildThumbs();
    this.syncCurrentPage();
  }

  get count(): number {
    return this.pages.length;
  }

  /** Cuộn tới trang `index` (đếm từ 0). Tính theo toạ độ thật nên đúng cả khi nội dung đang thu phóng. */
  goTo(index: number): void {
    const page = this.pages[Math.max(0, Math.min(this.pages.length - 1, index))];

    if (!page) {
      return;
    }

    const top = this.topOf(page) - this.scroll.getBoundingClientRect().top + this.scroll.scrollTop - 16;
    this.scroll.scrollTo({ top, behavior: 'smooth' });
  }

  destroy(): void {
    this.scroll.removeEventListener('scroll', this.handleScroll);

    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }

    this.observer?.disconnect();
    this.thumbs?.replaceChildren();
  }

  /** Toạ độ trên màn hình của đỉnh trang, có tính hệ số thu phóng hiện tại của phần tử. */
  private topOf(page: PageRef): number {
    const rect = page.element.getBoundingClientRect();
    const scale = page.total ? rect.height / page.total : 1;
    return rect.top + page.offset * (Number.isFinite(scale) && scale > 0 ? scale : 1);
  }

  private buildThumbs(): void {
    const container = this.thumbs;

    if (!container) {
      return;
    }

    container.replaceChildren();

    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              this.observer?.unobserve(entry.target);
              this.fillThumb(entry.target as HTMLElement);
            }
          });
        },
        { root: container, rootMargin: '300px 0px' },
      );
    }

    this.pages.forEach((page, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pdf-thumb';
      button.dataset['index'] = String(index);
      button.setAttribute('aria-label', `Trang ${index + 1}`);
      button.addEventListener('click', () => this.goTo(index));

      const box = document.createElement('div');
      box.className = 'thumb-box';
      box.style.width = `${THUMB_WIDTH}px`;
      box.style.height = `${Math.max(1, Math.round((page.height * THUMB_WIDTH) / page.width))}px`;

      const label = document.createElement('span');
      label.textContent = String(index + 1);

      button.append(box, label);
      container.appendChild(button);

      if (this.observer) {
        this.observer.observe(button);
      } else {
        this.fillThumb(button);
      }
    });
  }

  /**
   * Thu nhỏ bằng một lớp bọc riêng mang `transform`, để không đè lên transform mà thư viện dựng
   * (ví dụ PPTX) có thể đã đặt ngay trên phần tử trang. Với trang là một lát của phần tử dài,
   * lớp bọc dịch lên `offset` để khung chỉ lộ đúng lát đó.
   */
  private fillThumb(button: HTMLElement): void {
    const page = this.pages[Number(button.dataset['index'])];
    const box = button.querySelector<HTMLElement>('.thumb-box');

    if (!page || !box || box.firstChild) {
      return;
    }

    const clone = page.element.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    clone.style.margin = '0';

    const scale = THUMB_WIDTH / page.width;
    const scaler = document.createElement('div');
    scaler.setAttribute('aria-hidden', 'true');
    scaler.setAttribute('inert', '');
    scaler.style.cssText =
      `width:${page.width}px;height:${page.total}px;` +
      `transform:scale(${scale}) translateY(${-page.offset}px);` +
      'transform-origin:0 0;pointer-events:none;';
    scaler.appendChild(clone);
    box.appendChild(scaler);
  }

  /** Trang hiện tại là trang cuối cùng có mép trên nằm trên 35% chiều cao khung đọc. */
  private syncCurrentPage(): void {
    if (!this.pages.length) {
      return;
    }

    const line = this.scroll.getBoundingClientRect().top + this.scroll.clientHeight * 0.35;
    let index = 0;

    for (let i = 0; i < this.pages.length; i++) {
      if (this.topOf(this.pages[i]) <= line) {
        index = i;
      } else {
        break;
      }
    }

    if (index === this.current) {
      return;
    }

    this.current = index;
    this.markThumb(index);
    this.onPageChange(index + 1);
  }

  private markThumb(index: number): void {
    const container = this.thumbs;

    if (!container) {
      return;
    }

    container.querySelector('.pdf-thumb.is-current')?.classList.remove('is-current');
    const thumb = container.querySelector<HTMLElement>(`.pdf-thumb[data-index="${index}"]`);

    if (!thumb) {
      return;
    }

    thumb.classList.add('is-current');

    if (
      thumb.offsetTop < container.scrollTop ||
      thumb.offsetTop > container.scrollTop + container.clientHeight - 140
    ) {
      container.scrollTo({ top: thumb.offsetTop - 60, behavior: 'smooth' });
    }
  }
}
