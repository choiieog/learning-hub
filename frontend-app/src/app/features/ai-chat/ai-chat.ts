import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import type { AnimationItem } from 'lottie-web';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import {
  AiCitation,
  AiCitationCard,
  AiHistoryMessage,
  ReportCardState,
} from '../../core/models';
import { AiChatError, AiService } from '../../core/services/ai.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { getApiErrorMessages } from '../../core/utils/api-error.util';

interface PanelPlacement {
  left: number;
  top: number;
  maxHeight: number;
}

interface ChatMessageVm {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  documents: AiCitationCard[];
  /**
   * Câu trả lời về báo lỗi: `user` mở trang thư viện (bấm lá cờ),
   * `admin` mở đúng thẻ ở trang Tài liệu bị báo lỗi.
   */
  report?: 'user' | 'admin';
  /** Sinh viên đã nêu lý do lỗi trong chat: form báo lỗi điền sẵn câu này. */
  reportReason?: string;
  /** Nút lá cờ còn bấm được không — card đổi lời nhắc theo trạng thái này. */
  reportState?: ReportCardState;
  streaming?: boolean;
  /** Câu trả lời kết thúc bất thường: người dùng bấm dừng, hoặc lỗi giữa chừng. */
  status?: 'stopped' | 'failed';
}

/** Chiều cao tối đa ô nhập (px) trước khi hiện thanh cuộn — trùng `.ai-input` trong CSS. */
const COMPOSER_MAX_HEIGHT = 108;

/** Code backend trả khi user hết lượt hỏi trong ngày. */
const DAILY_LIMIT_CODE = 'AI_DAILY_LIMIT';

interface FabPosition {
  x: number;
  y: number;
}

/** Cách mép khi kéo; trùng với 8px trong `clamp` của CSS. */
const PANEL_MARGIN = 8;
const PANEL_WIDTH = 384;
/** `max-height` của panel — trùng với giá trị trong `ai-chat.css`. */
const PANEL_MAX_HEIGHT = 620;
const PANEL_MIN_HEIGHT = 240;
/** Khoảng cho phép khi người dùng tự kéo dãn chiều cao panel (px). */
const PANEL_RESIZE_MIN = 320;
const PANEL_RESIZE_MAX = 760;

/** Vùng bấm quanh con bot (trùng `.ai-fab` trong `ai-chat.css`). */
const FAB_SIZE = 112;
const FAB_MARGIN = 8;
/**
 * Vị trí bot chỉ nhớ trong **phiên đăng nhập hiện tại**: `sessionStorage` (đóng tab là quên)
 * và kèm `userId`, nên đăng xuất / đăng nhập tài khoản khác là bot về góc mặc định.
 */
const FAB_STORAGE_KEY = 'ai-fab-position';

interface StoredFabPosition extends FabPosition {
  userId: string;
}

function loadFabPosition(userId: string | null): FabPosition | null {
  if (!userId) {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(FAB_STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const value: unknown = JSON.parse(raw);

    if (typeof value !== 'object' || value === null) {
      return null;
    }

    const { userId: storedId, x, y } = value as Record<string, unknown>;

    if (storedId !== userId || typeof x !== 'number' || typeof y !== 'number') {
      return null;
    }

    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  }
}

/**
 * Trợ lý AI cho sinh viên: nút nổi + panel chat.
 *
 * - Stream câu trả lời bằng `fetch` + `ReadableStream` (xem `AiService.chat`), nên chữ
 *   hiện dần thay vì chờ cả câu.
 * - Mỗi câu trả lời kèm card tài liệu trích dẫn mở `/documents/:id`.
 * - Lỗi/hết hạn mức hiện trong panel và qua `ToastService` (toast chung của app).
 * - Lịch sử tải lần đầu mở panel; đóng/mở lại không mất nội dung đang có.
 */
@Component({
  selector: 'app-ai-chat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DecimalPipe],
  templateUrl: './ai-chat.html',
  styleUrl: './ai-chat.css',
  host: {
    '(document:keydown.escape)': 'onEscape()',
    '(window:resize)': 'onViewportResize()',
  },
})
export class AiChat {
  private readonly ai = inject(AiService);
  private readonly auth = inject(AuthService);
  private readonly toasts = inject(ToastService);

  private readonly injector = inject(Injector);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly fab = viewChild<ElementRef<HTMLButtonElement>>('fab');
  private readonly botSlot = viewChild<ElementRef<HTMLElement>>('bot');
  private readonly destroyRef = inject(DestroyRef);
  private abort: AbortController | null = null;
  private historyLoaded = false;
  private botAnimation: AnimationItem | null = null;
  /** Panel lớn lên (lịch sử về, câu trả lời dài ra) thì neo lại để không tràn lên con bot. */
  private panelObserver: ResizeObserver | null = null;
  private panelHeight = 0;
  /** `false` sau khi người dùng tự kéo panel: đừng tự neo lại làm mất chỗ họ đặt. */
  private panelAnchored = true;

  /** Animation Lottie đã vẽ xong chưa — chưa xong thì giữ icon tia sáng cũ. */
  protected readonly botReady = signal(false);
  /** Dưới 1024px nút được neo cố định trong dải dưới cùng nên không kéo được. */
  protected readonly fabDocked = signal(window.innerWidth < 1024);

  protected readonly open = signal(false);
  protected readonly messages = signal<ChatMessageVm[]>([]);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly loadingHistory = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly quotaExhausted = signal(false);
  protected readonly confirmClear = signal(false);
  /** Chiều cao do người dùng tự kéo; `null` = tự cao theo nội dung (tối đa `PANEL_MAX_HEIGHT`). */
  protected readonly customHeight = signal<number | null>(null);
  /** Vị trí panel; mỗi lần mở đều được đặt cạnh con bot. */
  protected readonly placement = signal<PanelPlacement | null>(null);
  /** Vị trí con bot; `null` = giữ mặc định góc dưới phải của CSS. */
  protected readonly fabPos = signal<FabPosition | null>(
    loadFabPosition(this.auth.currentUser()?.id ?? null),
  );
  /** Tài khoản đang giữ vị trí bot — đổi tài khoản/đăng xuất thì xoá vị trí đã nhớ. */
  private fabUserId: string | null = this.auth.currentUser()?.id ?? null;
  private fabDrag: {
    pointerId: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  /** Vừa kéo xong thì cú `click` đi kèm không được mở panel. */
  private fabMoved = false;
  /** Câu hỏi gần nhất — để nút "Thử lại" gửi lại khi trợ lý lỗi. */
  protected readonly lastQuestion = signal<string | null>(null);
  private drag: {
    pointerId: number;
    startX: number;
    startY: number;
    left: number;
    top: number;
    width: number;
    moved: boolean;
  } | null = null;

  private resize: {
    pointerId: number;
    edge: 'top' | 'bottom';
    left: number;
    top: number;
    bottom: number;
  } | null = null;

  /** Cùng một panel cho hai vai trò: chỉ khác lời chào, gợi ý và cách mở trích dẫn. */
  protected readonly isAdmin = this.auth.isAdmin;

  protected readonly suggestions = computed(() =>
    this.isAdmin()
      ? [
          'Kiểm tra các tài liệu đang chờ duyệt',
          'Danh sách thành viên đóng góp tích cực nhất',
          'Theo dõi hoạt động tải lên của người dùng mới'
        ]
      : [
          'Danh sách các môn học phổ biến',
          'Tài liệu nhiều lượt xem và đánh giá cao',
          'Tài liệu mới được cộng đồng chia sẻ',
        ],
  );

  protected readonly canSend = computed(
    () => this.draft().trim().length >= 2 && !this.sending() && !this.quotaExhausted(),
  );

  constructor() {
    afterNextRender(() => void this.mountBot(), { injector: this.injector });
    this.destroyRef.onDestroy(() => {
      this.botAnimation?.destroy();
      this.panelObserver?.disconnect();
    });

    // Đăng xuất hoặc đăng nhập tài khoản khác = phiên mới → bot về góc mặc định.
    effect(() => {
      const userId = this.auth.currentUser()?.id ?? null;

      if (userId !== this.fabUserId) {
        this.fabUserId = userId;
        this.clearFabPosition();
      }
    });
  }

  /** Một cú bấm lên bot: mở chat, hoặc đóng nếu đang mở. */
  protected toggle(): void {
    // Kéo thả xong trình duyệt vẫn bắn `click`; bỏ qua để không mở panel ngoài ý muốn.
    if (this.fabMoved) {
      this.fabMoved = false;
      return;
    }

    if (this.open()) {
      this.close();
    } else {
      this.openPanel();
    }
  }

  /** Giữ chuột/ngón tay trên con bot để kéo nó đi bất kỳ đâu. */
  protected startFabDrag(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    // Tablet/điện thoại: nút neo cố định trong dải dưới cùng, kéo sẽ không có tác dụng.
    if (this.fabDocked()) {
      return;
    }

    const element = this.fab()?.nativeElement;

    if (!element) {
      return;
    }

    const rect = element.getBoundingClientRect();
    this.fabMoved = false;
    this.fabDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: rect.left,
      y: rect.top,
      moved: false,
    };
    element.setPointerCapture(event.pointerId);
  }

  protected dragFab(event: PointerEvent): void {
    const drag = this.fabDrag;

    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    // Dưới ngưỡng này vẫn là một cú bấm mở chat, không phải kéo.
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 5) {
      return;
    }

    drag.moved = true;
    this.fabMoved = true;
    this.fabPos.set(this.clampFab(drag.x + dx, drag.y + dy));
  }

  protected endFabDrag(event: PointerEvent): void {
    const drag = this.fabDrag;

    if (drag?.pointerId !== event.pointerId) {
      return;
    }

    this.fabDrag = null;

    if (drag.moved) {
      this.saveFabPosition();
    }
  }

  protected close(): void {
    this.open.set(false);
    this.confirmClear.set(false);
    this.drag = null;
    this.resize = null;
    this.panelObserver?.disconnect();
    this.panelObserver = null;
    this.fab()?.nativeElement.focus();
  }

  protected onEscape(): void {
    if (this.open()) {
      this.close();
    }
  }

  /** Kéo panel bằng phần đầu; nút bên trong (xoá, đóng) vẫn bấm bình thường. */
  protected startDrag(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button')) {
      return;
    }

    const element = this.panel()?.nativeElement;

    if (!element) {
      return;
    }

    const rect = element.getBoundingClientRect();
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      width: element.offsetWidth,
      moved: false,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  protected dragTo(event: PointerEvent): void {
    const drag = this.drag;

    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    // Chỉ một cú click (chưa di chuyển) không được ghim/lưu vị trí.
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) {
      return;
    }

    drag.moved = true;
    this.panelAnchored = false;
    const element = this.panel()?.nativeElement;
    const height = element?.offsetHeight ?? this.panelHeight;
    const cap = this.placement()?.maxHeight ?? Math.min(PANEL_MAX_HEIGHT, window.innerHeight - PANEL_MARGIN * 2);
    this.placement.set(this.clamp(drag.left + dx, drag.top + dy, drag.width, height, cap));
  }

  protected endDrag(event: PointerEvent): void {
    const drag = this.drag;

    if (drag?.pointerId !== event.pointerId) {
      return;
    }

    // Panel chỉ nhớ trong phiên: mở lại sẽ tự căn theo chỗ con bot.
    this.drag = null;
  }

  /**
   * Kéo mép trên/dưới để đổi chiều cao. Mép đối diện đứng yên: kéo mép trên thì `top` đổi theo
   * để đáy panel (thường sát con bot) không dịch chuyển. Chiều cao luôn nằm trong
   * [`PANEL_RESIZE_MIN`, `PANEL_RESIZE_MAX`] và không vượt khỏi màn hình.
   */
  protected startResize(event: PointerEvent, edge: 'top' | 'bottom'): void {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    const element = this.panel()?.nativeElement;

    if (!element) {
      return;
    }

    const rect = element.getBoundingClientRect();
    this.resize = {
      pointerId: event.pointerId,
      edge,
      left: this.placement()?.left ?? rect.left,
      top: rect.top,
      bottom: rect.bottom,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  protected resizeTo(event: PointerEvent): void {
    const resize = this.resize;

    if (!resize || event.pointerId !== resize.pointerId) {
      return;
    }

    const viewportCap = Math.min(PANEL_RESIZE_MAX, window.innerHeight - PANEL_MARGIN * 2);
    let height: number;
    let top: number;

    if (resize.edge === 'top') {
      const max = Math.max(PANEL_RESIZE_MIN, Math.min(viewportCap, resize.bottom - PANEL_MARGIN));
      height = Math.min(Math.max(resize.bottom - event.clientY, PANEL_RESIZE_MIN), max);
      top = Math.max(PANEL_MARGIN, resize.bottom - height);
    } else {
      const max = Math.max(
        PANEL_RESIZE_MIN,
        Math.min(viewportCap, window.innerHeight - PANEL_MARGIN - resize.top),
      );
      height = Math.min(Math.max(event.clientY - resize.top, PANEL_RESIZE_MIN), max);
      top = resize.top;
    }

    // Người dùng đã tự chỉnh: đừng tự neo lại làm mất chỗ họ đặt.
    this.panelAnchored = false;
    this.panelHeight = height;
    this.customHeight.set(height);
    this.placement.set({ left: resize.left, top, maxHeight: viewportCap });
  }

  protected endResize(event: PointerEvent): void {
    if (this.resize?.pointerId === event.pointerId) {
      this.resize = null;
    }
  }

  /** Bấm đúp vào mép kéo: về chiều cao tự động và neo lại cạnh con bot. */
  protected resetHeight(): void {
    this.customHeight.set(null);
    this.panelAnchored = true;
    afterNextRender(() => this.placeNearBot(), { injector: this.injector });
  }

  /** Thu nhỏ cửa sổ không được đẩy panel ra ngoài màn hình. */
  protected onViewportResize(): void {
    this.fabDocked.set(window.innerWidth < 1024);

    const position = this.fabPos();

    if (position) {
      this.fabPos.set(this.clampFab(position.x, position.y));
    }

    const placement = this.placement();
    const element = this.panel()?.nativeElement;

    if (!placement || !this.open() || !element) {
      return;
    }

    const clamped = this.clamp(
      placement.left,
      placement.top,
      element.offsetWidth,
      element.offsetHeight,
      placement.maxHeight,
    );
    const fab = this.fab()?.nativeElement?.getBoundingClientRect();
    // Thu nhỏ cửa sổ có thể đẩy panel lên đúng chỗ con bot → neo lại cạnh bot.
    const overlaps =
      !!fab &&
      !(
        clamped.left + element.offsetWidth <= fab.left ||
        clamped.left >= fab.right ||
        clamped.top + element.offsetHeight <= fab.top ||
        clamped.top >= fab.bottom
      );

    if (overlaps) {
      this.placeNearBot();
    } else {
      this.placement.set(clamped);
    }
  }

  protected onDraft(event: Event): void {
    const element = event.target as HTMLTextAreaElement;
    this.draft.set(element.value);
    this.autosize(element);
  }

  /** Gửi lại câu hỏi vừa lỗi; bỏ cặp hỏi/đáp hỏng để hội thoại không lặp. */
  protected retry(): void {
    const question = this.lastQuestion();

    if (!question || this.sending() || this.quotaExhausted()) {
      return;
    }

    this.messages.update((list) => {
      const last = list.at(-1);
      const previous = list.at(-2);

      if (last?.role === 'assistant' && last.status && !last.content && previous?.role === 'user') {
        return list.slice(0, -2);
      }

      return list;
    });
    void this.send(question);
  }

  /** Ô nhập tự cao theo nội dung; chỉ cuộn khi vượt `COMPOSER_MAX_HEIGHT`. */
  private autosize(element: HTMLTextAreaElement | undefined = this.composer()?.nativeElement): void {
    if (!element) {
      return;
    }

    element.style.height = 'auto';
    const height = Math.min(element.scrollHeight, COMPOSER_MAX_HEIGHT);
    element.style.height = `${height}px`;
    const overflow = element.scrollHeight > COMPOSER_MAX_HEIGHT;
    element.style.overflowY = overflow ? 'auto' : 'hidden';
    element.classList.toggle('ai-input--overflow', overflow && element.scrollTop > 0);
  }

  /** Cuộn trong ô nhập: chỉ làm mờ mép trên khi thật sự còn chữ phía trên. */
  protected onComposerScroll(event: Event): void {
    const element = event.target as HTMLTextAreaElement;
    element.classList.toggle('ai-input--overflow', element.scrollTop > 0);
  }

  /** Enter gửi, Shift+Enter xuống dòng. */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.send();
    }
  }

  protected useSuggestion(text: string): void {
    void this.send(text);
  }

  /**
   * Admin luôn mở trích dẫn trong trang duyệt bài: `/documents/:id` nằm sau `studentGuard`
   * nên admin bị đá về `/admin/dashboard`. Sinh viên mở trang chi tiết tài liệu.
   *
   * Câu trả lời báo lỗi tài liệu thì mở trang thư viện (chỉ trang đó có nút lá cờ);
   * admin hỏi về báo lỗi thì mở trang Tài liệu bị báo lỗi.
   */
  protected citePath(document: AiCitationCard, message: ChatMessageVm): string {
    if (message.report === 'user') {
      return '/documents';
    }

    if (message.report === 'admin') {
      return '/admin/reports';
    }

    return this.isAdmin() ? '/admin/documents' : `/documents/${document.id}`;
  }

  /**
   * Query mở đúng tab + chọn sẵn tài liệu trong trang duyệt bài; sinh viên không cần.
   * Báo lỗi: `focus` lọc đúng tài liệu đó trong danh sách; sinh viên mở luôn popup lý do.
   */
  protected citeQuery(
    document: AiCitationCard,
    message: ChatMessageVm,
  ): Record<string, string> | null {
    if (message.report === 'user') {
      // `reason`: lý do sinh viên đã nói trong chat, form báo lỗi điền sẵn để họ bổ sung.
      return {
        focus: document.id,
        report: '1',
        ...(message.reportReason ? { reason: message.reportReason } : {}),
      };
    }

    if (message.report === 'admin') {
      return { focus: document.id };
    }

    if (!this.isAdmin()) {
      return null;
    }

    return {
      status: document.status === 'PENDING' ? 'PENDING' : 'APPROVED',
      documentId: document.id,
    };
  }

  protected stop(): void {
    this.abort?.abort();
  }

  protected async send(text?: string): Promise<void> {
    const message = (text ?? this.draft()).trim();

    if (message.length < 2 || this.sending() || this.quotaExhausted()) {
      return;
    }

    this.draft.set('');
    this.lastQuestion.set(message);
    this.error.set(null);
    this.confirmClear.set(false);

    const composer = this.composer()?.nativeElement;

    if (composer) {
      composer.value = '';
      this.autosize(composer);
    }

    this.messages.update((list) => [
      ...list,
      { id: `u-${Date.now()}`, role: 'user', content: message, documents: [] },
      {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: '',
        documents: [],
        streaming: true,
      },
    ]);
    this.sending.set(true);
    this.scrollToBottom();

    const controller = new AbortController();
    this.abort = controller;

    try {
      await this.ai.chat(
        message,
        {
          onDelta: (chunk) => this.appendToAnswer(chunk),
          onDone: (citations, messageId, intent, reportReason, reportState) =>
            this.finishAnswer(citations, messageId, intent, reportReason, reportState),
          onError: (reason) => this.fail(reason),
        },
        controller.signal,
      );
    } catch (error) {
      if (isAbortError(error)) {
        this.stopAnswer('stopped');
      } else {
        this.fail(errorText(error), isDailyLimit(error));
      }
    } finally {
      this.sending.set(false);
      this.abort = null;
      this.scrollToBottom();
    }
  }

  protected clearHistory(): void {
    if (!this.confirmClear()) {
      this.confirmClear.set(true);
      return;
    }

    this.ai.clear().subscribe({
      next: () => {
        this.messages.set([]);
        this.confirmClear.set(false);
        this.error.set(null);
        // Không mở lại hạn mức: số lượt đã hỏi trong ngày vẫn tính sau khi xoá hội thoại.
        this.toasts.success('Đã xoá hội thoại với trợ lý AI');
      },
      error: (error: unknown) => {
        this.confirmClear.set(false);
        this.toasts.error(errorText(error));
      },
    });
  }

  /** Bỏ markdown nhẹ để câu trả lời hiển thị gọn trong panel (không render HTML từ model). */
  protected display(content: string): string {
    return content
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      // Số trích dẫn [1] và link tài liệu đã có card bên dưới câu trả lời: bỏ khỏi câu chữ.
      .replace(/\s*\[\d+\]/g, '')
      // Model đôi khi gắn nhãn nguồn cho số liệu cá nhân — không có nghĩa với người đọc.
      .replace(/\s*\[\s*(profile|admin)\s*\]/gi, '')
      // Số mục quy tắc nội bộ ([2.1]) còn sót trong tin cũ đã lưu; backend đã lọc tin mới.
      .replace(/\s*\[\s*(mục\s*)?\d+(\.\d+)+\s*\]/gi, '')
      .replace(/<\/?\s*(profile|admin)\s*>/gi, '')
      .replace(/\s*\/documents\/[0-9a-f-]{36}/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+([.,;:!?])/g, '$1')
      // Đường kẻ ngang kiểu `---` của markdown không có nghĩa trong bubble.
      .replace(/^\s*[-*_]{3,}\s*$/gm, '')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Giữ nguyên cả panel trong khung nhìn, cách mép `PANEL_MARGIN`.
   *
   * `top` cắt theo **chiều cao thật** của panel: cắt theo 620px tối đa thì một panel chỉ cao
   * 400px bị chặn từ rất sớm, không kéo xuống sát mép dưới được. `maxHeight` nhận từ ngoài vào
   * để panel không tự phình ra trong lúc kéo.
   */
  private clamp(
    left: number,
    top: number,
    width: number,
    height: number,
    maxHeight: number,
  ): PanelPlacement {
    const maxLeft = Math.max(PANEL_MARGIN, window.innerWidth - width - PANEL_MARGIN);
    const visibleHeight = Math.max(height, PANEL_MIN_HEIGHT);
    const maxTop = Math.max(PANEL_MARGIN, window.innerHeight - visibleHeight - PANEL_MARGIN);
    const cap = Math.max(
      PANEL_MIN_HEIGHT,
      Math.min(maxHeight, window.innerHeight - PANEL_MARGIN * 2),
    );

    return {
      left: Math.min(Math.max(PANEL_MARGIN, left), maxLeft),
      top: Math.min(Math.max(PANEL_MARGIN, top), maxTop),
      maxHeight: cap,
    };
  }

  /**
   * Nạp animation Lottie cho nút mở chat (`public/chatbot.json` — bodymovin 5.9.6).
   *
   * - Nạp lười để `lottie-web` (CJS, ~250 kB) không nằm trong bundle khởi động.
   * - Thiếu file/hỏng mạng: `botReady` vẫn false nên icon tia sáng cũ hiển thị, app không lỗi.
   * - `prefers-reduced-motion`: không lặp, đứng ở khung 60 (lúc các bong bóng đã hiện đủ).
   */
  private async mountBot(): Promise<void> {
    const slot = this.botSlot()?.nativeElement;

    if (!slot) {
      return;
    }

    const { default: lottie } = await import('lottie-web');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animation = lottie.loadAnimation({
      container: slot,
      renderer: 'svg',
      loop: !reducedMotion,
      autoplay: !reducedMotion,
      path: '/chatbot.json',
    });

    this.botAnimation = animation;
    animation.addEventListener('DOMLoaded', () => {
      this.botReady.set(true);

      if (reducedMotion) {
        animation.goToAndStop(60, true);
      }
    });
  }

  private saveFabPosition(): void {
    const position = this.fabPos();
    const userId = this.auth.currentUser()?.id;

    if (!position || !userId) {
      return;
    }

    try {
      const stored: StoredFabPosition = { userId, x: position.x, y: position.y };
      window.sessionStorage.setItem(FAB_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Storage bị chặn: vị trí chỉ nhớ trong bộ nhớ, kéo vẫn chạy bình thường.
    }
  }

  /** Về góc mặc định: đăng xuất/đổi tài khoản, hoặc khi không đọc được storage. */
  private clearFabPosition(): void {
    this.fabPos.set(null);
    this.fabDrag = null;
    this.fabMoved = false;

    try {
      window.sessionStorage.removeItem(FAB_STORAGE_KEY);
    } catch {
      // Không xoá được thì lần đọc sau `userId` khác cũng bỏ qua giá trị cũ.
    }
  }

  private clampFab(x: number, y: number): FabPosition {
    const maxX = Math.max(FAB_MARGIN, window.innerWidth - FAB_SIZE - FAB_MARGIN);
    const maxY = Math.max(FAB_MARGIN, window.innerHeight - FAB_SIZE - FAB_MARGIN);

    return {
      x: Math.min(Math.max(FAB_MARGIN, x), maxX),
      y: Math.min(Math.max(FAB_MARGIN, y), maxY),
    };
  }

  /**
   * Chỗ mở panel: sát cạnh con bot, chọn phía đủ chỗ (ưu tiên phía nhiều chỗ hơn), và
   * `max-height` chỉ lấy đúng khoảng trống của phía đó để panel không trùm lên con bot.
   * `height` bỏ trống thì coi như panel cao tối đa (đặt chỗ trước khi panel render).
   */
  private plannedNearBot(height?: number): PanelPlacement | null {
    const element = this.fab()?.nativeElement;

    if (!element) {
      return null;
    }

    const rect = element.getBoundingClientRect();
    const margin = PANEL_MARGIN;
    const width = Math.min(PANEL_WIDTH, Math.max(240, window.innerWidth - margin * 2));
    const left = Math.min(
      Math.max(margin, rect.left + rect.width / 2 > window.innerWidth / 2 ? rect.right - width : rect.left),
      Math.max(margin, window.innerWidth - width - margin),
    );
    const spaceAbove = Math.max(0, rect.top - margin * 2);
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - margin * 2);
    const custom = this.customHeight();
    const panelHeight = height ?? Math.min(custom ?? PANEL_MAX_HEIGHT, window.innerHeight - margin * 2);

    // Đủ chỗ cả hai phía thì mở về phía nửa màn hình đối diện; chỉ một phía đủ thì theo phía đó;
    // không đủ cả hai (màn hình thấp) thì chọn phía rộng hơn và cắt `max-height` theo phía đó.
    const fitAbove = spaceAbove >= panelHeight;
    const fitBelow = spaceBelow >= panelHeight;
    const above = fitAbove === fitBelow ? spaceAbove > spaceBelow : fitAbove;
    const room = above ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(
      PANEL_MIN_HEIGHT,
      Math.min(custom ? PANEL_RESIZE_MAX : PANEL_MAX_HEIGHT, room),
    );
    const top = above
      ? Math.max(margin, rect.top - margin - Math.min(panelHeight, maxHeight))
      : Math.min(rect.bottom + margin, Math.max(margin, window.innerHeight - maxHeight - margin));

    return { left, top, maxHeight };
  }

  /** Căn panel theo chiều cao thật (gọi sau khi panel đã render). */
  private placeNearBot(): void {
    const panel = this.panel()?.nativeElement;

    if (!panel) {
      return;
    }

    this.panelHeight = panel.offsetHeight;
    const placement = this.plannedNearBot(this.panelHeight);

    if (placement) {
      this.panelAnchored = true;
      this.placement.set(placement);
    }
  }

  /**
   * Panel đổi chiều cao sau khi đã đặt chỗ (lịch sử tải xong, câu trả lời dài thêm):
   * neo lại để panel mở phía trên không tràn xuống đè con bot.
   */
  private observePanel(): void {
    const panel = this.panel()?.nativeElement;

    if (!panel || this.panelObserver) {
      return;
    }

    this.panelHeight = panel.offsetHeight;
    this.panelObserver = new ResizeObserver(() => {
      const element = this.panel()?.nativeElement;

      if (!element || !this.open()) {
        return;
      }

      const height = element.offsetHeight;

      // Bỏ qua thay đổi nhỏ và vòng lặp do chính việc neo lại gây ra.
      if (Math.abs(height - this.panelHeight) < 1 || Math.abs(height - this.panelHeight) > 400) {
        return;
      }

      this.panelHeight = height;

      // Người dùng đã kéo panel đi chỗ khác thì tôn trọng vị trí đó.
      if (this.panelAnchored) {
        this.placeNearBot();
      }
    });
    this.panelObserver.observe(panel);
  }

  private openPanel(): void {
    // Đặt chỗ trước khi render (ước lượng bằng chiều cao tối đa) để panel không nháy ở góc
    // cũ, rồi căn lại theo chiều cao thật ngay sau lần render đầu.
    const planned = this.plannedNearBot();

    if (planned) {
      this.placement.set(planned);
    }

    this.open.set(true);
    afterNextRender(
      () => {
        this.placeNearBot();
        this.observePanel();
        // @if tạo lại khung cuộn mỗi lần mở (scrollTop về 0): luôn xuống tin mới nhất.
        this.scrollToBottom();
      },
      { injector: this.injector },
    );

    if (!this.historyLoaded) {
      this.loadHistory();
    }

    queueMicrotask(() => this.composer()?.nativeElement.focus());
  }

  private loadHistory(): void {
    this.loadingHistory.set(true);

    this.ai.history(20).subscribe({
      next: (history) => {
        this.messages.set(toViewModels(history));
        this.historyLoaded = true;
        this.loadingHistory.set(false);
        this.scrollToBottom();
      },
      error: () => {
        // Lỗi tải lịch sử không chặn chat mới; panel vẫn dùng được, lần mở sau tải lại.
        this.loadingHistory.set(false);
        this.historyLoaded = true;
      },
    });
  }

  private appendToAnswer(chunk: string): void {
    this.messages.update((list) => {
      const last = list.at(-1);

      if (last?.role !== 'assistant') {
        return list;
      }

      return [...list.slice(0, -1), { ...last, content: last.content + chunk }];
    });
    this.scrollToBottom();
  }

  private finishAnswer(
    citations: AiCitation[],
    messageId: string,
    intent?: 'report' | 'admin-report',
    reportReason?: string,
    reportState?: ReportCardState,
  ): void {
    this.messages.update((list) => {
      const last = list.at(-1);

      if (last?.role !== 'assistant') {
        return list;
      }

      return [
        ...list.slice(0, -1),
        {
          ...last,
          id: messageId,
          streaming: false,
          report:
            intent === 'admin-report' ? 'admin' : intent === 'report' ? 'user' : undefined,
          reportReason: intent === 'report' ? reportReason : undefined,
          reportState: intent === 'report' ? reportState : undefined,
          documents: citations.map(toCitationCard),
        },
      ];
    });
    this.scrollToBottom();
  }

  /** Đánh dấu câu trả lời đang stream là đã dừng/lỗi; template hiển thị nhãn trạng thái thay cho chữ. */
  private stopAnswer(status: 'stopped' | 'failed'): void {
    this.messages.update((list) => {
      const last = list.at(-1);

      if (last?.role !== 'assistant' || !last.streaming) {
        return list;
      }

      return [...list.slice(0, -1), { ...last, streaming: false, status }];
    });
  }

  private fail(reason: string, dailyLimit = false): void {
    if (dailyLimit) {
      // Thẻ hạn mức đã nói rõ; không thêm banner lỗi thứ hai.
      this.quotaExhausted.set(true);
    } else {
      this.error.set(reason);
    }

    // Panel đang mở thì thông báo trong panel là đủ; toast chỉ khi người dùng đã đóng panel.
    if (!this.open()) {
      this.toasts.error(reason);
    }

    this.stopAnswer('failed');
  }

  private scrollToBottom(): void {
    const apply = () => {
      const element = this.scroller()?.nativeElement;

      if (element) {
        element.scrollTop = element.scrollHeight;
      }
    };

    // Microtask cho trường hợp DOM đã sẵn; `afterNextRender` cho trường hợp nội dung vừa đổi
    // (mở lại panel, lịch sử vừa tải) và chỉ có chiều cao đúng sau lần render kế tiếp.
    queueMicrotask(apply);
    afterNextRender(apply, { injector: this.injector });
  }
}

/**
 * Lịch sử → tin nhắn hiển thị.
 *
 * Card dẫn tới đâu do backend nhận diện (`historyReportCard` trong `ai-chat.service.ts`, dùng
 * chung `ai-intent.ts` với câu trả lời thật). Frontend không đoán lại bằng regex riêng.
 */
function toViewModels(history: AiHistoryMessage[]): ChatMessageVm[] {
  return history.map((message) => {
    const report =
      message.intent === 'admin-report'
        ? ('admin' as const)
        : message.intent === 'report'
          ? ('user' as const)
          : undefined;
    const view = {
      ...toViewModel(message, report),
      reportState: message.reportState,
      // Lý do lưu theo từng tin: tải lại lịch sử, card vẫn điền sẵn đúng lý do.
      reportReason: report === 'user' ? message.reportReason : undefined,
    };

    // Hỏi đúng một lượt báo gần nhất thì chỉ có một thẻ, kể cả khi bản ghi cũ lưu ba id.
    return message.reportLatest
      ? { ...view, documents: view.documents.slice(0, 1) }
      : view;
  });
}

function toViewModel(
  message: AiHistoryMessage,
  report: 'user' | 'admin' | undefined,
): ChatMessageVm {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    report,
    documents: message.documents.map((document) => ({
      id: document.id,
      title: document.title,
      subjectName: document.subjectName,
      ratingAvg: document.ratingAvg,
      status: document.status,
    })),
  };
}

function toCitationCard(citation: AiCitation): AiCitationCard {
  return {
    id: citation.documentId,
    title: citation.title,
    subjectName: citation.subject.name,
    status: citation.documentStatus,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function isDailyLimit(error: unknown): boolean {
  return error instanceof AiChatError && error.code === DAILY_LIMIT_CODE;
}

function errorText(error: unknown): string {
  if (error instanceof AiChatError) {
    return error.message;
  }

  if (error instanceof HttpErrorResponse) {
    return getApiErrorMessages(error).join(' ');
  }

  return 'Không gọi được trợ lý AI. Vui lòng thử lại.';
}