import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { renderAsync } from 'docx-preview';
import { Subscription, firstValueFrom } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { DocumentService } from '../../../core/services/document.service';
import { apiErrorMessage, getApiErrorCode } from '../../../core/utils/api-error.util';
import { fileExtension } from '../../../core/utils/format.util';
import { DownloadModal } from '../../../shared/components/download-modal/download-modal';
import { readDocxFlow } from './engine/docx-flow';
import { matchWordLineHeights, paginateDocx } from './engine/docx-paginate';
import { ElementPages, type PageRef, pageRefsForSection, wholePages } from './engine/element-pages';
import { PdfPages } from './engine/pdf-pages';

type ViewerKind = 'pdf' | 'docx' | 'pptx' | 'other';
type RenderableKind = Exclude<ViewerKind, 'other'>;

interface PendingFile {
  kind: RenderableKind;
  buffer: ArrayBuffer;
}

/** Tay cầm tệp của File System Access API (Chromium); lib.dom chưa có nên khai báo phần cần dùng. */
interface SaveFileHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  remove?(): Promise<void>;
}

interface SaveFilePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<SaveFileHandle>;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const PPTX_MAX_WIDTH = 1100;

const MIME_TYPES: Record<string, string> = {
  PDF: 'application/pdf',
  DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  PPTX: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * Trang đọc nội dung một tệp đính kèm trong tab riêng.
 *
 * Nhận `?src=` (đường dẫn tệp do backend trả) và `?name=` từ danh sách tệp đính kèm:
 * - PDF: tải tệp qua HTTP (kèm access token) rồi vẽ bằng `pdf.js` (cuộn liên tục, ảnh thu nhỏ,
 *   chuyển trang, thu phóng);
 * - DOCX: tải qua HTTP rồi dựng bằng `docx-preview` (thuần client), thu phóng bằng CSS;
 * - PPTX: tải qua HTTP rồi dựng từng slide bằng `pptx-preview` (thuần client);
 * - Định dạng khác (.doc, .ppt…): chỉ còn lối tải về.
 *
 * Tải qua HTTP thay vì trỏ thẳng vào URL để request có access token (endpoint `/api/files` chặn
 * tệp của bài chưa duyệt) và để báo được lỗi 401/403/404 ngay trên trang thay vì hiện JSON thô.
 *
 * Chỉ chấp nhận đường dẫn cùng origin bắt đầu bằng `/api/files/`, nên query param không
 * thể dùng để nhúng nội dung từ website khác.
 */
@Component({
  selector: 'app-document-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DownloadModal],
  templateUrl: './document-viewer.html',
  styleUrl: './document-viewer.css',
})
export class DocumentViewerPage {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly title = inject(Title);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  private readonly documents = inject(DocumentService);

  protected readonly isAdmin = this.auth.isAdmin;
  protected readonly fileName = signal('');
  protected readonly kind = signal<ViewerKind>('other');
  protected readonly invalid = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly downloadUrl = signal<string | null>(null);
  /** Đang chờ backend trừ lượt tải trước khi lưu tệp. */
  protected readonly downloading = signal(false);
  /** Hết lượt tải: mở popup hướng dẫn đăng tài liệu để có thêm lượt. */
  protected readonly noCredits = signal(false);
  protected readonly downloadError = signal<string | null>(null);
  /** Popup xác nhận trước khi trừ lượt: chưa gọi backend cho tới khi người dùng đồng ý. */
  protected readonly confirmingDownload = signal(false);
  /** Lượt tải hiện có (null nếu không biết) và số lượt còn lại sau khi tải. */
  protected readonly creditsLeft = computed(() => {
    const value: unknown = this.auth.currentUser()?.downloadCredits;
    return typeof value === 'number' ? value : null;
  });
  protected readonly creditsAfter = computed(() => {
    const left = this.creditsLeft();
    return left === null ? null : Math.max(0, left - 1);
  });
  /** Trình duyệt có hộp thoại "Lưu thành…" của trang (Chromium) → chọn nơi lưu xong mới trừ lượt. */
  protected readonly savePickerSupported =
    typeof window !== 'undefined' && typeof (window as unknown as SaveFilePickerWindow).showSaveFilePicker === 'function';
  /** Tài liệu đang đọc, do trang trước truyền vào (`?doc=`) để nút quay lại mở đúng tài liệu đó. */
  private readonly docId = signal<string | null>(null);
  /** Tab trạng thái của trang duyệt (admin) để quay lại đúng tab vừa xem. */
  private readonly docStatus = signal<string | null>(null);
  /** Mục đã mở tài liệu (`?from=my-documents`), để nút quay lại giữ đúng breadcrumb. */
  private readonly from = signal<string | null>(null);
  /** Trang chi tiết truyền `?own=1` khi người xem chính là tác giả (mục "Đã chia sẻ" đã có `from`). */
  private readonly own = signal(false);
  /**
   * Vì sao lần tải này không tốn lượt (khớp `registerDownload` ở backend): admin hoặc bài của chính mình.
   * `null` = tài liệu của người khác → hỏi xác nhận trừ 1 lượt.
   */
  protected readonly freeReason = computed<'admin' | 'author' | null>(() => {
    if (this.isAdmin()) {
      return 'admin';
    }

    return this.own() || this.from() === 'my-documents' ? 'author' : null;
  });
  protected readonly fileType = computed(() => fileExtension(this.fileName()) || 'định dạng này');

  /** Quay lại đúng chỗ vừa mở tệp: chi tiết tài liệu (sinh viên) hoặc tài liệu đang chọn (quản trị). */
  protected readonly backLink = computed<(string | number)[]>(() => {
    const docId = this.docId();

    if (this.isAdmin()) {
      return ['/admin/documents'];
    }

    return docId ? ['/documents', docId] : ['/documents'];
  });
  /** Trang duyệt đọc `status`/`documentId` từ URL để chọn sẵn đúng tài liệu và đúng tab. */
  protected readonly backQuery = computed<Record<string, string>>((): Record<string, string> => {
    const docId = this.docId();

    if (!this.isAdmin()) {
      // Quay lại chi tiết của bài mở từ "Đã chia sẻ" phải giữ `from`, nếu không breadcrumb
      // lại nhảy về "Thư viện tài liệu".
      const from = this.from();
      return from === 'my-documents' ? { from } : {};
    }

    if (!docId) {
      return {};
    }

    return { status: this.docStatus() ?? 'PENDING', documentId: docId };
  });
  protected readonly backLabel = computed(() => {
    if (this.isAdmin()) {
      return 'Quay lại';
    }

    return this.docId() ? 'Quay lại' : 'Về danh sách';
  });

  protected readonly zoom = signal(1);
  protected readonly zoomLabel = computed(() => `${Math.round(this.zoom() * 100)}%`);
  protected readonly page = signal(1);
  protected readonly pageCount = signal(0);
  /** PPTX gọi là "slide", PDF/DOCX gọi là "trang". */
  protected readonly pageLabel = computed(() => (this.kind() === 'pptx' ? 'Slide' : 'Trang'));
  protected readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 900);
  protected readonly busy = signal(false);
  protected readonly fullscreen = signal(false);

  private readonly shell = viewChild<ElementRef<HTMLElement>>('shell');
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');
  private readonly thumbs = viewChild<ElementRef<HTMLElement>>('thumbs');

  /** Buffer đã tải xong nhưng khung đọc chưa có trong DOM; dựng ngay khi nó xuất hiện. */
  private readonly pending = signal<PendingFile | null>(null);
  /** Blob URL đang dùng cho nút tải — phải revoke khi mở tệp khác/rời trang để không rò rỉ bộ nhớ. */
  private objectUrl: string | null = null;
  /** Chính blob đó, dùng để ghi thẳng vào nơi người dùng chọn lưu. */
  private fileBlob: Blob | null = null;
  private fileRequest?: Subscription;

  /** Buffer của tệp đang mở, giữ lại để dựng lại PPTX khi đổi mức thu phóng. */
  private buffer: ArrayBuffer | null = null;
  /** Mỗi lần dựng mới tăng số này; bản dựng chậm của tệp/mức cũ thấy số đã đổi thì tự bỏ. */
  private drawToken = 0;
  private pdf: PdfPages | null = null;
  /** Điều hướng trang cho DOCX/PPTX (PDF có `PdfPages` riêng). */
  private elementPages: ElementPages | null = null;
  private docxContainer: HTMLElement | null = null;
  private docxPageWidth = 0;
  private pptxContainer: HTMLElement | null = null;
  private pptxTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.docId.set(params.get('doc'));
      this.docStatus.set(params.get('status'));
      this.from.set(params.get('from'));
      this.own.set(params.get('own') === '1');
      this.open(params.get('src'), params.get('name') ?? '');
    });

    // Không hẹn giờ: hiệu ứng chạy lại đúng khi view đã tạo xong khung đọc (viewChild là signal).
    effect(() => {
      const host = this.host()?.nativeElement;
      const job = this.pending();

      if (!host || !job) {
        return;
      }

      this.pending.set(null);
      untracked(() => void this.draw(job, host));
    });

    this.destroyRef.onDestroy(() => {
      this.fileRequest?.unsubscribe();
      this.disposeViewer();
      this.releaseObjectUrl();
    });
  }

  /* ------------------------------ thao tác trên thanh công cụ ------------------------------ */

  protected zoomBy(factor: number): void {
    this.applyZoom(this.zoom() * factor);
  }

  /** Vừa chiều rộng: PDF/DOCX theo khung đọc, PPTX đã tự co theo khung nên về 100%. */
  protected fitWidth(): void {
    const kind = this.kind();

    if (kind === 'pdf' && this.pdf) {
      this.applyZoom(this.pdf.fitZoom());
    } else if (kind === 'docx') {
      this.applyZoom(this.docxFitZoom());
    } else {
      this.applyZoom(1);
    }
  }

  protected toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  protected step(delta: number): void {
    this.pager()?.goTo(this.page() - 1 + delta);
  }

  protected jump(raw: string): void {
    const target = Number.parseInt(raw, 10);

    if (Number.isFinite(target)) {
      this.pager()?.goTo(target - 1);
    }
  }

  private pager(): { goTo(index: number): void } | null {
    return this.pdf ?? this.elementPages;
  }

  protected toggleFullscreen(): void {
    const shell = this.shell()?.nativeElement;

    if (!shell) {
      return;
    }

    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void shell.requestFullscreen?.().catch(() => undefined);
    }
  }

  /** Ctrl/⌘ + lăn chuột để thu phóng, giống trình xem tệp thông thường. */
  protected onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }

    event.preventDefault();
    this.zoomBy(event.deltaY < 0 ? 1.08 : 1 / 1.08);
  }

  @HostListener('document:fullscreenchange')
  protected onFullscreenChange(): void {
    const shell = this.shell()?.nativeElement;
    this.fullscreen.set(!!shell && document.fullscreenElement === shell);
  }

  @HostListener('document:keydown', ['$event'])
  protected onKeydown(event: KeyboardEvent): void {
    // Popup đang mở: Esc để đóng, các phím tắt của trình xem tạm ngưng.
    if (this.noCredits() || this.confirmingDownload()) {
      if (event.key === 'Escape') {
        this.closeCredits();
        this.cancelDownload();
        event.preventDefault();
      }
      return;
    }

    const target = event.target as HTMLElement | null;
    const typing =
      !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (typing || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    if (this.kind() === 'other' || this.loading() || this.error() || this.invalid()) {
      return;
    }

    switch (event.key) {
      case '+':
      case '=':
        this.zoomBy(1.15);
        break;
      case '-':
      case '_':
        this.zoomBy(1 / 1.15);
        break;
      case '0':
        this.fitWidth();
        break;
      case 'f':
      case 'F':
        this.toggleFullscreen();
        break;
      case 's':
      case 'S':
        this.toggleSidebar();
        break;
      case 'ArrowRight':
      case 'PageDown':
        if (!this.pager()) {
          return;
        }
        this.step(1);
        break;
      case 'ArrowLeft':
      case 'PageUp':
        if (!this.pager()) {
          return;
        }
        this.step(-1);
        break;
      default:
        return;
    }

    event.preventDefault();
  }

  /* ------------------------------------- mở và tải tệp ------------------------------------- */

  /** Đọc query param, chỉ giữ đường dẫn tệp cùng origin và quyết định cách hiển thị. */
  private open(raw: string | null, name: string): void {
    this.fileRequest?.unsubscribe();
    this.releaseObjectUrl();
    this.drawToken++;
    this.disposeViewer();

    const url = internalFilePath(raw);
    const label = name || url?.split('/').pop() || '';
    const extension = fileExtension(label || url || '');
    const kind: ViewerKind =
      extension === 'PDF'
        ? 'pdf'
        : extension === 'DOCX'
          ? 'docx'
          : extension === 'PPTX'
            ? 'pptx'
            : 'other';

    this.pending.set(null);
    this.error.set(null);
    this.downloadError.set(null);
    this.downloadUrl.set(null);
    this.fileName.set(label);
    this.kind.set(kind);
    this.invalid.set(url === null);
    this.zoom.set(1);
    this.page.set(1);
    this.pageCount.set(0);
    this.busy.set(false);
    this.title.setTitle(`${label || 'Xem tệp'} · Learning Hub`);

    if (!url) {
      this.loading.set(false);
      return;
    }

    this.fetchFile(url, kind);
  }

  /**
   * Tải tệp một lần rồi tuỳ định dạng: dựng PDF/DOCX/PPTX hoặc chỉ giữ blob cho nút tải.
   * Lỗi 401/403/404 được đổi thành câu giải thích thay vì JSON của API.
   */
  private fetchFile(url: string, kind: ViewerKind): void {
    this.loading.set(true);

    this.fileRequest = this.http
      .get(url, { responseType: 'arraybuffer' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (buffer) => {
          const typed = buffer as ArrayBuffer;

          this.buffer = typed;
          const blob = new Blob([typed], { type: this.mimeType() });
          this.fileBlob = blob;
          this.objectUrl = URL.createObjectURL(blob);
          this.downloadUrl.set(this.objectUrl);

          // Dựng sau khi template tạo khung đọc; định dạng khác hiển thị ngay lối tải về.
          if (kind !== 'other') {
            this.pending.set({ kind, buffer: typed });
          }

          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(this.messageFor(error));
          this.loading.set(false);
        },
      });
  }

  /**
   * Bấm "Tải xuống": chỉ mở popup xác nhận, CHƯA trừ lượt. Trước đây lượt bị trừ ngay lúc bấm,
   * trong khi hộp thoại lưu tệp của trình duyệt hiện sau đó và trang không biết người dùng
   * bấm Lưu hay Huỷ, nên huỷ rồi vẫn mất lượt.
   */
  protected askDownload(): void {
    const href = this.downloadUrl();

    if (!href || this.downloading()) {
      return;
    }

    // Không rõ tài liệu (mở trang bằng link lẻ): không có chỗ trừ lượt, tải như trước.
    if (!this.docId()) {
      this.saveFile(href);
      return;
    }

    this.downloadError.set(null);

    // Hết lượt và không thuộc diện miễn phí: mở thẳng popup hướng dẫn, khỏi hỏi xác nhận hay nơi lưu.
    const unlimited = (this.auth.currentUser()?.level ?? 0) >= 10;

    if (!this.freeReason() && !unlimited && this.creditsLeft() === 0) {
      this.noCredits.set(true);
      return;
    }

    this.confirmingDownload.set(true);
  }

  protected cancelDownload(): void {
    this.confirmingDownload.set(false);
  }

  /**
   * Người dùng đã đồng ý trong popup. Thứ tự: (1) Chromium hỏi nơi lưu tệp — Huỷ thì dừng, chưa mất
   * lượt; (2) backend trừ lượt (hết lượt → popup hướng dẫn); (3) ghi tệp. Trình duyệt không có hộp
   * thoại của trang thì dựa vào bước xác nhận ở popup rồi tải như bình thường.
   */
  protected async confirmDownload(): Promise<void> {
    const href = this.downloadUrl();
    const docId = this.docId();
    this.confirmingDownload.set(false);

    if (!href || !docId || this.downloading()) {
      return;
    }

    this.downloading.set(true);
    this.downloadError.set(null);

    // Phải gọi trước mọi `await` để còn nằm trong lần bấm của người dùng (yêu cầu của trình duyệt).
    let target: SaveFileHandle | null = null;

    try {
      target = await this.pickSaveTarget();
    } catch (error: unknown) {
      if (isAbortError(error)) {
        this.downloading.set(false);
        return;
      }

      // Hộp thoại không mở được (khung nhúng, thiếu quyền…): quay về cách tải thường.
      target = null;
    }

    try {
      const grant = await firstValueFrom(this.documents.requestDownload(docId));
      this.syncCredits(grant.remaining);
    } catch (error: unknown) {
      this.downloading.set(false);
      void discardEmptyFile(target);

      if (getApiErrorCode(error) === 'NO_DOWNLOAD_CREDITS') {
        this.syncCredits(0);
        this.noCredits.set(true);
        return;
      }

      this.downloadError.set(apiErrorMessage(error));
      return;
    }

    try {
      const blob = this.fileBlob;

      if (target && blob) {
        await writeBlob(target, blob);
      } else {
        this.saveFile(href);
      }
    } catch {
      // Ghi vào nơi đã chọn bị lỗi (mất quyền, ổ đầy…): lượt đã trừ nên vẫn tải bằng cách thường.
      this.saveFile(href);
    } finally {
      this.downloading.set(false);
    }
  }

  /** Mở hộp thoại "Lưu thành…" của Chromium; trình duyệt khác trả về null. */
  private pickSaveTarget(): Promise<SaveFileHandle | null> {
    const win = window as unknown as SaveFilePickerWindow;

    if (typeof win.showSaveFilePicker !== 'function') {
      return Promise.resolve(null);
    }

    const name = this.fileName() || 'tai-lieu';
    const extension = fileExtension(name);
    const mime = MIME_TYPES[extension];

    return win.showSaveFilePicker({
      suggestedName: name,
      types: mime ? [{ description: extension, accept: { [mime]: [`.${extension.toLowerCase()}`] } }] : undefined,
    });
  }

  protected closeCredits(): void {
    this.noCredits.set(false);
  }

  /** Lưu blob đang dùng cho bản xem trước — không gọi lại mạng, không đổi URL tệp. */
  private saveFile(href: string): void {
    const link = document.createElement('a');
    link.href = href;
    link.download = this.fileName() || 'tai-lieu';
    link.click();
  }

  /** Cập nhật số lượt trong phiên để trang hồ sơ hiển thị đúng mà không cần tải lại. */
  private syncCredits(remaining: number | null): void {
    const user = this.auth.currentUser();

    if (!user || remaining === null) {
      return;
    }

    this.auth.setCurrentUser({ ...user, downloadCredits: remaining });
  }

  /* ------------------------------------------ dựng ------------------------------------------ */

  private async draw(job: PendingFile, host: HTMLElement): Promise<void> {
    const token = ++this.drawToken;
    this.busy.set(true);

    try {
      if (job.kind === 'pdf') {
        await this.drawPdf(job.buffer, host, token);
      } else if (job.kind === 'docx') {
        await this.drawDocx(job.buffer, host, token);
      } else {
        await this.drawPptx(job.buffer, host, token);
      }
    } catch (error: unknown) {
      if (token === this.drawToken) {
        this.disposeViewer();
        this.error.set(this.renderMessage(error));
      }
    } finally {
      if (token === this.drawToken) {
        this.busy.set(false);
      }
    }
  }

  private async drawPdf(buffer: ArrayBuffer, host: HTMLElement, token: number): Promise<void> {
    const scroller = this.scroller()?.nativeElement;

    if (!scroller) {
      return;
    }

    const viewer = new PdfPages(scroller, host, this.thumbs()?.nativeElement ?? null, (page) =>
      this.page.set(page),
    );
    this.pdf = viewer;

    const count = await viewer.load(buffer);

    if (token !== this.drawToken) {
      viewer.destroy();
      return;
    }

    const fit = viewer.fitZoom();
    this.pageCount.set(count);
    this.page.set(1);
    this.zoom.set(fit);
    viewer.setZoom(fit);
  }

  /**
   * Mỗi bản dựng vẽ vào container riêng của nó. Khi người dùng mở tệp khác, container cũ bị
   * gỡ khỏi DOM nên bản dựng chậm của tệp trước chỉ còn ghi vào node đã rời DOM — không thể
   * ghi đè nội dung tệp mới.
   */
  private async drawDocx(buffer: ArrayBuffer, host: HTMLElement, token: number): Promise<void> {
    host.replaceChildren();

    const container = document.createElement('div');
    container.className = 'docx-host';
    host.appendChild(container);
    this.docxContainer = container;

    // Đọc thuộc tính ngắt trang (giữ bảng cùng nhau, ngắt trang trước…) song song với lúc dựng.
    const flowsPromise = readDocxFlow(buffer);

    const options = {
      className: 'docx',
      inWrapper: true,
      breakPages: true,
      // Dùng ngắt trang Word đã lưu sẵn trong tệp (nếu có) để chia trang đúng như khi mở bằng Word.
      ignoreLastRenderedPageBreak: false,
      useBase64URL: true,
    };

    try {
      // `experimental` tính vị trí dừng của phím Tab theo đúng khổ giấy (mặc định mỗi tab chỉ là một
      // dấu cách rộng nên thụt dòng nhỏ hơn Word, đoạn mã/danh sách bị ngắn lại và dồn thêm dòng vào trang).
      await renderAsync(buffer, container, undefined, { ...options, experimental: true });
    } catch {
      // Tính năng thử nghiệm lỗi với tệp lạ: dựng lại không dùng nó thay vì báo lỗi.
      container.replaceChildren();
      await renderAsync(buffer, container, undefined, options);
    }

    if (token !== this.drawToken || container !== this.docxContainer) {
      container.remove();
      return;
    }

    // Chiều cao đo được quyết định chỗ ngắt trang nên phải chờ phông chữ tải xong.
    if ('fonts' in document) {
      await document.fonts.ready;
    }

    const flows = await flowsPromise;

    if (token !== this.drawToken || container !== this.docxContainer) {
      container.remove();
      return;
    }

    // Giãn dòng phải đúng nghĩa của Word trước khi chia trang, nếu không một trang chứa quá nhiều dòng.
    matchWordLineHeights(container);

    // Tách tờ dài (tệp không có ngắt trang) thành các trang thật trước khi đo và dựng ảnh thu nhỏ.
    paginateDocx(container, flows);

    // Đo chiều rộng trang và dựng ảnh thu nhỏ khi chưa thu phóng, rồi mới áp mức vừa khung.
    const sections = Array.from(container.querySelectorAll<HTMLElement>('section.docx'));
    this.docxPageWidth = sections[0]?.offsetWidth ?? 0;
    this.attachPages(sections.flatMap((section) => pageRefsForSection(section)));
    const fit = this.docxFitZoom();
    this.zoom.set(fit);
    container.style.zoom = String(fit);
  }

  private async drawPptx(buffer: ArrayBuffer, host: HTMLElement, token: number): Promise<void> {
    const scroller = this.scroller()?.nativeElement;
    const { init } = await import('pptx-preview');

    if (token !== this.drawToken) {
      return;
    }

    host.replaceChildren();

    const container = document.createElement('div');
    container.className = 'pptx-host';
    host.appendChild(container);
    this.pptxContainer = container;

    const base = Math.min((scroller?.clientWidth ?? 0) - 48, PPTX_MAX_WIDTH);
    const width = Math.max(320, Math.round(base * this.zoom()));

    await init(container, { width, height: Math.round((width * 9) / 16), mode: 'list' }).preview(buffer);

    if (token !== this.drawToken || container !== this.pptxContainer) {
      container.remove();
      return;
    }

    this.attachPages(wholePages(this.releasePptxHeight(container, host)));
  }

  /**
   * `pptx-preview` (chế độ list) đặt cho khung bao ngoài một chiều cao cố định và tự cuộn bên
   * trong, nên chỉ thấy một slide kèm thanh cuộn riêng và bị lệch khỏi khung đọc. Gỡ giới hạn
   * chiều cao/cuộn của mọi phần tử bao quanh slide để các slide xếp dọc và cuộn theo khung đọc.
   * Trả về các slide theo thứ tự.
   */
  private releasePptxHeight(container: HTMLElement, host: HTMLElement): HTMLElement[] {
    let slides = Array.from(container.querySelectorAll<HTMLElement>('.pptx-preview-slide-wrapper'));

    if (!slides.length) {
      // Phòng khi thư viện đổi tên class: lấy các con trực tiếp của khung bao có kích thước.
      const wrapper = container.firstElementChild;
      slides = Array.from(wrapper?.children ?? []).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el.offsetHeight > 0,
      );
    }

    let node: HTMLElement | null = slides[0]?.parentElement ?? container.firstElementChild as HTMLElement | null;

    while (node && node !== host && node !== container.parentElement) {
      node.style.height = 'auto';
      node.style.maxHeight = 'none';
      node.style.overflow = 'visible';
      node = node.parentElement;
    }

    return slides;
  }

  /** Dựng cột ảnh thu nhỏ + bộ chuyển trang cho DOCX/PPTX. */
  private attachPages(pages: PageRef[]): void {
    const scroller = this.scroller()?.nativeElement;

    this.elementPages?.destroy();
    this.elementPages = null;
    this.pageCount.set(pages.length);
    this.page.set(1);

    if (!scroller || !pages.length) {
      return;
    }

    this.elementPages = new ElementPages(scroller, this.thumbs()?.nativeElement ?? null, pages, (page) =>
      this.page.set(page),
    );
  }

  private applyZoom(value: number): void {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));

    if (next === this.zoom()) {
      return;
    }

    this.zoom.set(next);
    const kind = this.kind();

    if (kind === 'pdf') {
      this.pdf?.setZoom(next);
    } else if (kind === 'docx' && this.docxContainer) {
      this.docxContainer.style.zoom = String(next);
    } else if (kind === 'pptx') {
      // PPTX phải dựng lại theo chiều rộng mới; chờ người dùng dừng bấm rồi mới dựng.
      clearTimeout(this.pptxTimer);
      this.pptxTimer = setTimeout(() => {
        const host = this.host()?.nativeElement;

        if (host && this.buffer) {
          void this.draw({ kind: 'pptx', buffer: this.buffer }, host);
        }
      }, 200);
    }
  }

  private docxFitZoom(): number {
    const available = (this.scroller()?.nativeElement.clientWidth ?? 0) - 48;

    if (!this.docxPageWidth || available <= 0) {
      return 1;
    }

    return Math.max(0.3, Math.min(1, Math.round((available / this.docxPageWidth) * 100) / 100));
  }

  /* ----------------------------------------- dọn dẹp ----------------------------------------- */

  private disposeViewer(): void {
    clearTimeout(this.pptxTimer);
    this.pdf?.destroy();
    this.pdf = null;
    this.elementPages?.destroy();
    this.elementPages = null;
    this.docxContainer = null;
    this.pptxContainer = null;
    this.docxPageWidth = 0;
    this.buffer = null;
  }

  private mimeType(): string {
    return MIME_TYPES[fileExtension(this.fileName())] ?? 'application/octet-stream';
  }

  private messageFor(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401) {
        return 'Bạn cần đăng nhập để xem tệp này';
      }

      if (error.status === 403) {
        return 'Tệp này đang chờ duyệt nên chỉ tác giả và quản trị viên xem được';
      }

      if (error.status === 404) {
        return 'Tệp không tồn tại hoặc đã bị xoá';
      }
    }

    return 'Không tải được tệp để xem trước';
  }

  private renderMessage(error: unknown): string {
    if (error instanceof Error && error.name === 'PasswordException') {
      return 'Tệp PDF được đặt mật khẩu nên chưa xem trước được, hãy tải về để mở';
    }

    return 'Không dựng được bản xem trước tệp này';
  }

  private releaseObjectUrl(): void {
    this.fileBlob = null;

    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}

/** Chỉ nhận đường dẫn tệp do backend trả (`/api/files/...`) trên chính origin hiện tại. */
function internalFilePath(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/api/files/')) {
    return null;
  }

  try {
    const url = new URL(raw, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function writeBlob(handle: SaveFileHandle, blob: Blob): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

/** Hộp thoại lưu đã tạo sẵn tệp rỗng; nếu sau đó không trừ được lượt thì dọn đi (không hỗ trợ thì bỏ qua). */
async function discardEmptyFile(handle: SaveFileHandle | null): Promise<void> {
  try {
    await handle?.remove?.();
  } catch {
    // Không xoá được thì để nguyên.
  }
}