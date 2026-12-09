import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

/** 100% = kích thước CSS thật của trang (96dpi), vì PDF tính theo điểm 72dpi. */
const BASE_SCALE = 96 / 72;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
/** Chiều rộng hiển thị (px CSS) của ảnh thu nhỏ trong cột bên. */
const THUMB_CSS_WIDTH = 150;
/** Đường dẫn worker do angular.json sao chép từ node_modules/pdfjs-dist/build. */
const WORKER_PATH = 'assets/pdfjs/pdf.worker.min.mjs';

/**
 * Vẽ một tệp PDF thành danh sách trang cuộn liên tục kèm cột ảnh thu nhỏ.
 *
 * - Mỗi trang là một khung đúng kích thước ngay từ đầu; canvas chỉ được vẽ khi trang sắp
 *   lọt vào khung nhìn nên tệp hàng trăm trang vẫn nhẹ.
 * - Mỗi lần đổi mức thu phóng tăng `generation`, nên bản vẽ dở của mức cũ không ghi đè mức mới.
 * - Thư viện pdf.js được nạp động để không làm nặng bundle của các trang khác.
 */
export class PdfPages {
  private doc: PDFDocumentProxy | null = null;
  private pages: PDFPageProxy[] = [];
  private zoom = 1;
  private generation = 0;
  private current = -1;
  private frame = 0;
  private destroyed = false;
  private pageObserver: IntersectionObserver | null = null;
  private thumbObserver: IntersectionObserver | null = null;

  private readonly scroll: HTMLElement;
  private readonly host: HTMLElement;
  private readonly thumbs: HTMLElement | null;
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
    host: HTMLElement,
    thumbs: HTMLElement | null,
    onPageChange: (page: number) => void,
  ) {
    this.scroll = scroll;
    this.host = host;
    this.thumbs = thumbs;
    this.onPageChange = onPageChange;
    this.scroll.addEventListener('scroll', this.handleScroll, { passive: true });
  }

  /** Tải tài liệu, dựng cột thumbnail và trả về số trang. */
  async load(buffer: ArrayBuffer): Promise<number> {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(WORKER_PATH, document.baseURI).toString();

    // pdf.js chiếm quyền buffer truyền vào nên đưa bản sao để buffer gốc còn dùng được.
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)) }).promise;

    if (this.destroyed) {
      void doc.destroy();
      return 0;
    }

    this.doc = doc;
    this.pages = await Promise.all(
      Array.from({ length: doc.numPages }, (_, index) => doc.getPage(index + 1)),
    );

    if (this.destroyed) {
      return 0;
    }

    this.buildThumbs();
    return this.pages.length;
  }

  /** Mức thu phóng để trang đầu vừa chiều rộng khung đọc (không phóng quá 150% cho dễ đọc). */
  fitZoom(): number {
    const first = this.pages[0];

    if (!first) {
      return 1;
    }

    const width = first.getViewport({ scale: BASE_SCALE }).width;
    const available = this.scroll.clientWidth - 48;

    return clamp(Math.round((available / width) * 100) / 100, MIN_ZOOM, 1.5);
  }

  /** Dựng lại khung các trang theo mức mới, giữ nguyên vị trí cuộn tương đối. */
  setZoom(zoom: number): void {
    if (this.destroyed) {
      return;
    }

    this.zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const generation = ++this.generation;
    const ratio = this.scroll.scrollHeight ? this.scroll.scrollTop / this.scroll.scrollHeight : 0;
    const scale = this.zoom * BASE_SCALE;

    this.pageObserver?.disconnect();

    const fragment = document.createDocumentFragment();
    this.pages.forEach((page, index) => {
      const viewport = page.getViewport({ scale });
      const frame = document.createElement('div');
      frame.className = 'pdf-page';
      frame.dataset['index'] = String(index);
      frame.style.width = `${Math.floor(viewport.width)}px`;
      frame.style.height = `${Math.floor(viewport.height)}px`;
      fragment.appendChild(frame);
    });
    this.host.replaceChildren(fragment);
    this.scroll.scrollTop = ratio * this.scroll.scrollHeight;

    const frames = Array.from(this.host.children) as HTMLElement[];

    if (typeof IntersectionObserver === 'undefined') {
      frames.forEach((frame) => void this.renderPage(frame, generation));
    } else {
      this.pageObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              void this.renderPage(entry.target as HTMLElement, generation);
            }
          });
        },
        { root: this.scroll, rootMargin: '800px 0px' },
      );
      frames.forEach((frame) => this.pageObserver?.observe(frame));
    }

    this.syncCurrentPage();
  }

  /** Cuộn tới trang `index` (đếm từ 0). */
  goTo(index: number): void {
    const target = this.host.children[clamp(index, 0, this.pages.length - 1)] as HTMLElement | undefined;

    if (target) {
      this.scroll.scrollTo({ top: target.offsetTop - 16, behavior: 'smooth' });
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.scroll.removeEventListener('scroll', this.handleScroll);

    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }

    this.pageObserver?.disconnect();
    this.thumbObserver?.disconnect();
    this.host.replaceChildren();
    this.thumbs?.replaceChildren();
    void this.doc?.destroy();
    this.doc = null;
    this.pages = [];
  }

  private async renderPage(frame: HTMLElement, generation: number): Promise<void> {
    if (frame.dataset['generation'] === String(generation)) {
      return;
    }

    frame.dataset['generation'] = String(generation);

    const page = this.pages[Number(frame.dataset['index'])];
    const context = this.createCanvas(page, this.zoom * BASE_SCALE);

    if (!page || !context) {
      return;
    }

    try {
      await page.render({ canvasContext: context.ctx, viewport: context.viewport }).promise;

      if (generation === this.generation && !this.destroyed) {
        frame.replaceChildren(context.canvas);
        frame.classList.add('is-ready');
      }
    } catch {
      // Lần vẽ bị huỷ hoặc lỗi: cho phép thử lại khi trang cuộn tới lần nữa.
      if (generation === this.generation) {
        delete frame.dataset['generation'];
      }
    }
  }

  /** Canvas có độ phân giải theo màn hình (tối đa 2x) nhưng hiển thị đúng kích thước CSS. */
  private createCanvas(page: PDFPageProxy | undefined, scale: number) {
    if (!page) {
      return null;
    }

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const cssViewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(cssViewport.width * ratio);
    canvas.height = Math.floor(cssViewport.height * ratio);
    canvas.style.width = `${Math.floor(cssViewport.width)}px`;
    canvas.style.height = `${Math.floor(cssViewport.height)}px`;

    const ctx = canvas.getContext('2d');

    return ctx ? { canvas, ctx, viewport: page.getViewport({ scale: scale * ratio }) } : null;
  }

  private buildThumbs(): void {
    const container = this.thumbs;

    if (!container) {
      return;
    }

    this.thumbObserver?.disconnect();
    container.replaceChildren();

    const observe = typeof IntersectionObserver !== 'undefined';

    if (observe) {
      this.thumbObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              this.thumbObserver?.unobserve(entry.target);
              void this.renderThumb(entry.target as HTMLElement);
            }
          });
        },
        { root: container, rootMargin: '300px 0px' },
      );
    }

    this.pages.forEach((page, index) => {
      const viewport = page.getViewport({ scale: 1 });
      // Vẽ ở độ phân giải gấp 2–3 lần kích thước hiển thị (theo mật độ điểm ảnh của màn hình),
      // nếu không canvas nhỏ bị kéo giãn cho vừa cột và chữ bị nhòe.
      const ratio = Math.max(2, Math.min(window.devicePixelRatio || 1, 3));
      const width = Math.round(THUMB_CSS_WIDTH * ratio);
      const height = Math.round((width * viewport.height) / viewport.width);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pdf-thumb';
      button.dataset['index'] = String(index);
      button.setAttribute('aria-label', `Trang ${index + 1}`);
      button.addEventListener('click', () => this.goTo(index));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.style.aspectRatio = `${width} / ${height}`;

      const label = document.createElement('span');
      label.textContent = String(index + 1);

      button.append(canvas, label);
      container.appendChild(button);

      if (this.thumbObserver) {
        this.thumbObserver.observe(button);
      } else {
        void this.renderThumb(button);
      }
    });
  }

  private async renderThumb(button: HTMLElement): Promise<void> {
    const page = this.pages[Number(button.dataset['index'])];
    const canvas = button.querySelector('canvas');
    const ctx = canvas?.getContext('2d');

    if (!page || !canvas || !ctx) {
      return;
    }

    const scale = canvas.width / page.getViewport({ scale: 1 }).width;

    try {
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale }) }).promise;
    } catch {
      // Ảnh thu nhỏ hỏng không ảnh hưởng việc đọc.
    }
  }

  /** Trang hiện tại là trang cuối cùng có mép trên nằm trên 35% chiều cao khung đọc. */
  private syncCurrentPage(): void {
    const frames = this.host.children;

    if (!frames.length) {
      return;
    }

    const line = this.scroll.getBoundingClientRect().top + this.scroll.clientHeight * 0.35;
    let index = 0;

    for (let i = 0; i < frames.length; i++) {
      if (frames[i].getBoundingClientRect().top <= line) {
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

    if (thumb.offsetTop < container.scrollTop || thumb.offsetTop > container.scrollTop + container.clientHeight - 140) {
      container.scrollTo({ top: thumb.offsetTop - 60, behavior: 'smooth' });
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
