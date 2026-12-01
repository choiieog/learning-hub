import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { AiCitation, AiCitationCard, AiHistoryMessage } from '../../core/models';
import { AiChatError, AiService } from '../../core/services/ai.service';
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
  streaming?: boolean;
}

/** Code backend trả khi user hết lượt hỏi trong ngày. */
const DAILY_LIMIT_CODE = 'AI_DAILY_LIMIT';

/** Vị trí panel người dùng đã kéo, để lần tải trang sau mở đúng chỗ. */
const PLACEMENT_STORAGE_KEY = 'ai-chat-placement';

/** Cách mép khi kéo panel; trùng với 8px trong `clamp` của CSS. */
const PANEL_MARGIN = 8;
/** `max-height` của panel — trùng với giá trị trong `ai-chat.css`. */
const PANEL_MAX_HEIGHT = 620;
const PANEL_MIN_HEIGHT = 240;

/** Đọc vị trí đã lưu; dữ liệu hỏng/không có thì trả `null` (panel dính góc như mặc định). */
function loadPlacement(): PanelPlacement | null {
  try {
    const raw = window.localStorage.getItem(PLACEMENT_STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const value: unknown = JSON.parse(raw);

    if (typeof value !== 'object' || value === null) {
      return null;
    }

    const { left, top, maxHeight } = value as Record<string, unknown>;

    if (typeof left !== 'number' || typeof top !== 'number' || typeof maxHeight !== 'number') {
      return null;
    }

    return Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(maxHeight)
      ? { left, top, maxHeight }
      : null;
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
  private readonly toasts = inject(ToastService);

  private readonly injector = inject(Injector);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly fab = viewChild<ElementRef<HTMLButtonElement>>('fab');
  private abort: AbortController | null = null;
  private historyLoaded = false;

  protected readonly open = signal(false);
  protected readonly messages = signal<ChatMessageVm[]>([]);
  protected readonly draft = signal('');
  protected readonly sending = signal(false);
  protected readonly loadingHistory = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly quotaExhausted = signal(false);
  protected readonly confirmClear = signal(false);
  /** Vị trí panel sau khi người dùng kéo; `null` = vẫn dính góc dưới phải như mặc định. */
  protected readonly placement = signal<PanelPlacement | null>(loadPlacement());
  private drag: {
    pointerId: number;
    startX: number;
    startY: number;
    left: number;
    top: number;
    width: number;
    moved: boolean;
  } | null = null;

  protected readonly suggestions = [
    'Tài liệu ôn thi môn Giải tích 2 có những chương nào?',
    'Tìm đề cương môn Cấu trúc dữ liệu và giải thuật',
    'Có tài liệu nào về đạo hàm riêng không?',
  ];

  protected readonly canSend = computed(
    () => this.draft().trim().length >= 2 && !this.sending() && !this.quotaExhausted(),
  );

  protected toggle(): void {
    if (this.open()) {
      this.close();
    } else {
      this.openPanel();
    }
  }

  protected close(): void {
    this.open.set(false);
    this.confirmClear.set(false);
    this.drag = null;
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
    this.placement.set(this.clamp(drag.left + dx, drag.top + dy, drag.width));
  }

  protected endDrag(event: PointerEvent): void {
    const drag = this.drag;

    if (drag?.pointerId !== event.pointerId) {
      return;
    }

    this.drag = null;

    if (drag.moved) {
      this.savePlacement();
    }
  }

  /** Nhấp đúp phần đầu: trả panel về góc dưới phải và quên vị trí đã lưu. */
  protected resetPlacement(event: MouseEvent): void {
    if ((event.target as HTMLElement).closest('button')) {
      return;
    }

    this.drag = null;
    this.placement.set(null);

    try {
      window.localStorage.removeItem(PLACEMENT_STORAGE_KEY);
    } catch {
      // Storage bị chặn: bỏ vị trí trong phiên là đủ.
    }
  }

  /** Thu nhỏ cửa sổ không được đẩy panel ra ngoài màn hình. */
  protected onViewportResize(): void {
    const placement = this.placement();
    const element = this.panel()?.nativeElement;

    if (!placement || !this.open() || !element) {
      return;
    }

    // Không cần ghi lại: mỗi lần mở panel đều kẹp lại từ vị trí đã lưu.
    this.placement.set(this.clamp(placement.left, placement.top, element.offsetWidth));
  }

  protected onDraft(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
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

  protected stop(): void {
    this.abort?.abort();
  }

  protected async send(text?: string): Promise<void> {
    const message = (text ?? this.draft()).trim();

    if (message.length < 2 || this.sending() || this.quotaExhausted()) {
      return;
    }

    this.draft.set('');
    this.error.set(null);
    this.confirmClear.set(false);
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
          onDone: (citations, messageId) => this.finishAnswer(citations, messageId),
          onError: (reason) => this.fail(reason),
        },
        controller.signal,
      );
    } catch (error) {
      if (isAbortError(error)) {
        this.stopAnswer();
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
        this.quotaExhausted.set(false);
        this.toasts.success('Đã xoá hội thoại với trợ lý AI.');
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
      // Đường kẻ ngang kiểu `---` của markdown không có nghĩa trong bubble.
      .replace(/^\s*[-*_]{3,}\s*$/gm, '')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Giữ nguyên cả panel trong khung nhìn, cách mép `PANEL_MARGIN`.
   *
   * Dùng chiều cao tối đa (không phải chiều cao hiện tại) để panel còn chỗ lớn thêm khi lịch sử
   * tải xong, thay vì bị đẩy tràn mép dưới.
   */
  private clamp(left: number, top: number, width: number): PanelPlacement {
    const maxHeight = Math.max(
      PANEL_MIN_HEIGHT,
      Math.min(PANEL_MAX_HEIGHT, window.innerHeight - PANEL_MARGIN * 2),
    );
    const maxLeft = Math.max(PANEL_MARGIN, window.innerWidth - width - PANEL_MARGIN);
    const maxTop = Math.max(PANEL_MARGIN, window.innerHeight - maxHeight - PANEL_MARGIN);

    return {
      left: Math.min(Math.max(PANEL_MARGIN, left), maxLeft),
      top: Math.min(Math.max(PANEL_MARGIN, top), maxTop),
      maxHeight,
    };
  }

  private savePlacement(): void {
    const placement = this.placement();

    if (!placement) {
      return;
    }

    try {
      window.localStorage.setItem(PLACEMENT_STORAGE_KEY, JSON.stringify(placement));
    } catch {
      // Chế độ riêng tư/chặn storage: vị trí chỉ nhớ trong phiên, không làm hỏng kéo.
    }
  }

  private openPanel(): void {
    this.open.set(true);

    if (this.placement()) {
      afterNextRender(() => this.onViewportResize(), { injector: this.injector });
    }

    if (!this.historyLoaded) {
      this.loadHistory();
    }

    queueMicrotask(() => this.composer()?.nativeElement.focus());
  }

  private loadHistory(): void {
    this.loadingHistory.set(true);

    this.ai.history(20).subscribe({
      next: (history) => {
        this.messages.set(history.map(toViewModel));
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

  private finishAnswer(citations: AiCitation[], messageId: string): void {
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
          documents: citations.map(toCitationCard),
        },
      ];
    });
    this.scrollToBottom();
  }

  private stopAnswer(): void {
    this.messages.update((list) => {
      const last = list.at(-1);

      if (last?.role !== 'assistant') {
        return list;
      }

      return [
        ...list.slice(0, -1),
        {
          ...last,
          streaming: false,
          content: last.content || 'Đã dừng câu trả lời.',
        },
      ];
    });
  }

  private fail(reason: string, dailyLimit = false): void {
    if (dailyLimit) {
      this.quotaExhausted.set(true);
    }

    this.error.set(reason);
    this.toasts.error(reason);
    this.stopAnswer();
  }

  private scrollToBottom(): void {
    queueMicrotask(() => {
      const element = this.scroller()?.nativeElement;

      if (element) {
        element.scrollTop = element.scrollHeight;
      }
    });
  }
}

function toViewModel(message: AiHistoryMessage): ChatMessageVm {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    documents: message.documents.map((document) => ({
      id: document.id,
      title: document.title,
      subjectName: document.subjectName,
      ratingAvg: document.ratingAvg,
    })),
  };
}

function toCitationCard(citation: AiCitation): AiCitationCard {
  return {
    id: citation.documentId,
    title: citation.title,
    subjectName: citation.subject.name,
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
