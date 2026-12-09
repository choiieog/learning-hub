import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  PLATFORM_ID,
  SimpleChanges,
  ViewChild,
  inject,
} from '@angular/core';

import { DEFAULT_FONT, WARP_CAROUSEL_CARDS, WarpCard } from './warp-carousel.data';
import {
  DRIFT,
  GLState,
  LEAD,
  Pose,
  PosedCard,
  REST_PHASE,
  RGB,
  STEP_FRAMES,
  autoplayProgress,
  createGL,
  drawFallback,
  glowShape,
  mod,
  paintCard,
  parseColor,
  poseAt,
  spin,
  spinN,
  uploadCards,
  CH,
  CW,
} from './warp-carousel.engine';

interface Live {
  P: number;
  from: number;
  to: number;
  t0: number;
  n: number;
  v: number;
  mode: 'rest' | 'spin' | 'drag' | 'spring' | 'fade';
  nextAuto: number;
  autoPending: boolean;
  fadeFrom: number;
  fadeT0: number;
  dragX: number;
  dragP: number;
  downX: number;
  moved: boolean;
  lastT: number;
  visible: boolean;
  hiddenAt: number;
}

/**
 * Warp Carousel cho Angular (standalone component, WebGL2 + đường lui Canvas 2D).
 *
 * <app-warp-carousel [(index)]="i" [autoplay]="true" />
 *
 * - Không điều khiển (uncontrolled): chỉ truyền `defaultIndex`, lắng nghe `(indexChange)` nếu cần.
 * - Điều khiển (controlled): truyền `[index]` và cập nhật lại trong `(indexChange)`, hoặc dùng `[(index)]`.
 * - Component lấp đầy phần tử cha (width/height 100%), nếu cha không có chiều cao thì dùng tỉ lệ 5 / 4, tối thiểu 420px.
 *   Dùng `class` hoặc `style` trên thẻ host để ghi đè như với phần tử thường.
 */
@Component({
  selector: 'app-warp-carousel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas aria-hidden="true"></canvas>
    <div #live class="wc-live" aria-live="polite"></div>
  `,
  styles: [
    `
      :host {
        display: block;
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 420px;
        aspect-ratio: 5 / 4;
        overflow: hidden;
        touch-action: pan-y;
        user-select: none;
        -webkit-user-select: none;
        cursor: grab;
        outline: none;
      }
      canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
      }
      .wc-live {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
    `,
  ],
  host: {
    role: 'region',
    'aria-roledescription': 'carousel',
    '[attr.aria-label]': 'ariaLabel',
    tabindex: '0',
    '[style.background]': 'background',
  },
})
export class WarpCarouselComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  /** Các thẻ trên vòng, theo thứ tự. Thẻ kế tiếp luôn đi vào từ bên phải. Bốn là số thiết kế; ít hơn sẽ được lặp cho đủ vòng. */
  @Input() cards: WarpCard[] = WARP_CAROUSEL_CARDS;
  /** Chỉ số thẻ phía trước khi điều khiển từ ngoài. Dùng cùng với `indexChange`. */
  @Input() index?: number;
  /** Thẻ phía trước ban đầu khi không điều khiển. */
  @Input() defaultIndex = 0;
  /** Phát ra khi thẻ phía trước cần đổi: autoplay, kéo, bấm hoặc phím mũi tên. */
  @Output() indexChange = new EventEmitter<number>();
  /** Tự quay sang thẻ kế tiếp theo giờ. */
  @Input() autoplay = true;
  /** Số giây giữa hai lần autoplay. Khoảng dài hơn chỉ kéo dãn đuôi chậm, ngắn hơn nén cả đường cong. */
  @Input() interval = 3.6667;
  /** Số thẻ tiến mỗi lần autoplay. Bản gốc quay hai thẻ một lần nên thẻ ở giữa vụt qua. */
  @Input() step = 2;
  /** Màu nền sân khấu phía sau vòng. */
  @Input() background = '#f0f0f0';
  /** Ghi đè màu quầng sáng trên và dưới của mọi thẻ. */
  @Input() glow?: string;
  /** Cường độ lóe kiểu kính góc rộng ở mép trái và phải, 0 đến 1. */
  @Input() warp = 1;
  /** Font stack cho toàn bộ chữ trên thẻ. */
  @Input() font = DEFAULT_FONT;
  /** Đóng băng hoạt ảnh tại số giây autoplay này. Dùng cho ảnh tĩnh và kiểm thử. */
  @Input() seconds?: number;
  /** Tên truy cập cho vùng carousel. */
  @Input() ariaLabel = 'Các thẻ định dạng tệp';

  @ViewChild('canvas', { static: true }) private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('live', { static: true }) private liveRef!: ElementRef<HTMLDivElement>;

  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;
  private readonly zone = inject(NgZone);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private canvas!: HTMLCanvasElement;
  private list: WarpCard[] = [];
  private N = 4;
  private inner = 0;
  private lastIndex = 0;
  private startIdx = 0;
  private reduced = false;
  private viewReady = false;
  private disposed = true;
  private forceFallback = false;

  private gls: GLState | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private cardCanvases: HTMLCanvasElement[] = [];
  private texW = 0;
  private W = 0;
  private H = 0;
  private unit = 1;
  private raf = 0;
  private bg: RGB = [240, 240, 240];
  private glowCols: RGB[] = [];
  private inView = true;
  private lost = false;

  private ro?: ResizeObserver;
  private io?: IntersectionObserver;
  private setupCleanups: (() => void)[] = [];
  private baseCleanups: (() => void)[] = [];

  private readonly poseArr = new Float32Array(32);
  private readonly glowArr = new Float32Array(24);
  private readonly shapeArr = new Float32Array(24);

  private readonly live: Live = {
    P: 0,
    from: 0,
    to: 0,
    t0: 0,
    n: STEP_FRAMES,
    v: 0,
    mode: 'rest',
    nextAuto: Infinity,
    autoPending: false,
    fadeFrom: 0,
    fadeT0: 0,
    dragX: 0,
    dragP: 0,
    downX: 0,
    moved: false,
    lastT: 0,
    visible: true,
    hiddenAt: 0,
  };

  /* ---------------- giá trị suy ra ---------------- */

  private get realCount(): number {
    return this.cards && this.cards.length ? this.cards.length : WARP_CAROUSEL_CARDS.length;
  }
  private get stepN(): number {
    return Math.max(1, Math.round(this.step));
  }
  private get gap(): number {
    return Math.max(0.5, this.interval);
  }
  private get controlled(): boolean {
    return this.index !== undefined && this.index !== null;
  }
  private get current(): number {
    return this.controlled ? (this.index as number) : this.inner;
  }

  private buildList(): void {
    const src = this.cards && this.cards.length ? this.cards : WARP_CAROUSEL_CARDS;
    const out: WarpCard[] = [];
    while (out.length < 4) out.push(...src);
    this.list = out;
    this.N = out.length;
  }

  /* ---------------- vòng đời ---------------- */

  ngOnInit(): void {
    this.buildList();
    this.inner = this.defaultIndex;
    const cur = this.current;
    this.lastIndex = cur;
    this.startIdx = cur;
    const L = this.live;
    L.P = L.from = L.to = L.fadeFrom = cur;
    this.canvas = this.canvasRef.nativeElement;
    this.updateAnnouncement();
  }

  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    this.viewReady = true;
    this.zone.runOutsideAngular(() => {
      this.attachBaseListeners();
      this.setup(true);
    });
  }

  ngOnChanges(ch: SimpleChanges): void {
    if (!this.viewReady) return;
    this.zone.runOutsideAngular(() => {
      if (ch['cards'] || ch['background'] || ch['glow'] || ch['font']) {
        this.buildList();
        this.teardown();
        this.setup(false);
        this.updateAnnouncement();
      }
      if (ch['index']) this.syncIndex();
      if (ch['seconds'] || ch['autoplay'] || ch['warp'] || ch['step'] || ch['interval']) this.refresh();
    });
  }

  ngOnDestroy(): void {
    this.teardown();
    this.baseCleanups.forEach((f) => f());
    this.baseCleanups = [];
  }

  /* ---------------- đồng bộ chỉ số ---------------- */

  /** Một thay đổi của chỉ số hiệu lực bắt đầu một lần quay (hoặc cross-fade khi giảm chuyển động). */
  private syncIndex(): void {
    const L = this.live;
    const prev = this.lastIndex;
    const cur = this.current;
    this.lastIndex = cur;
    this.updateAnnouncement();
    if (prev === cur) return;
    let delta = cur - prev;
    if (this.controlled && Math.abs(delta) > this.realCount / 2) delta -= Math.sign(delta) * this.realCount;
    const now = performance.now() / 1000;
    const fromAuto = L.autoPending;
    L.autoPending = false;
    if (this.reduced) {
      L.fadeFrom = L.P;
      L.P = Math.round(L.P) + delta;
      L.mode = 'fade';
      L.fadeT0 = now;
    } else if (L.mode !== 'spring') {
      const base = Math.round(L.P - DRIFT) + delta;
      L.from = L.P;
      L.to = base + DRIFT;
      L.t0 = now;
      L.n = fromAuto ? this.gap * 30 : STEP_FRAMES;
      L.mode = 'spin';
    }
    if (!fromAuto) L.nextAuto = now + this.gap;
    this.kick();
  }

  private emitIndex(next: number): void {
    if (!this.indexChange.observed) return;
    const out = mod(next, this.realCount);
    // đang chạy ngoài NgZone (rAF), nên đưa sự kiện về trong zone để cha cập nhật giao diện
    this.zone.run(() => this.indexChange.emit(out));
  }

  private request(next: number): void {
    this.emitIndex(next);
    if (!this.controlled) {
      this.inner = next;
      this.syncIndex();
    }
  }

  private updateAnnouncement(): void {
    const front = this.list[mod(this.current, this.N)];
    const text = front ? `${front.title.replace('\n', ' ')}: ${front.value}${front.unit || ''}. ${front.footer || ''}` : '';
    const el = this.liveRef?.nativeElement;
    if (el && el.textContent !== text) el.textContent = text;
  }

  /* ---------------- thiết lập và dọn dẹp dựng hình ---------------- */

  private setup(intro: boolean): void {
    this.disposed = false;
    let canvas = this.canvas;
    this.gls = this.forceFallback ? null : createGL(canvas);
    this.ctx2d = null;
    if (!this.gls) {
      if (!this.forceFallback) {
        // canvas đã từng cấp ngữ cảnh WebGL thì không cấp được 2D, nên thay bằng canvas sạch
        const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
        canvas.replaceWith(fresh);
        this.canvas = canvas = fresh;
        this.forceFallback = true;
      }
      this.ctx2d = canvas.getContext('2d');
    }
    this.cardCanvases = [];
    this.texW = 0;
    this.bg = parseColor(this.background, [240, 240, 240]);
    const glowOverride = this.glow ? parseColor(this.glow) : null;
    this.glowCols = this.list.map((c) => glowOverride ?? parseColor(c.glow || '#7fd0f0'));

    const L = this.live;
    const t0 = performance.now() / 1000;
    if (intro) {
      // bản gốc mở ra giữa lúc nghỉ, ngay trước lần quay đầu tiên
      if (this.autoplay && !this.reduced && this.seconds === undefined) {
        const cur = this.current;
        L.from = cur - this.stepN + DRIFT;
        L.to = cur + DRIFT;
        L.t0 = t0 - REST_PHASE / 30;
        L.n = STEP_FRAMES;
        L.mode = 'spin';
        L.P = L.from + (L.to - L.from) * spin(REST_PHASE);
        L.nextAuto = t0 + LEAD;
      } else {
        L.nextAuto = t0 + this.gap;
      }
    }

    this.resize();

    this.ro = new ResizeObserver(() => {
      this.resize();
      this.draw(performance.now() / 1000);
    });
    this.ro.observe(this.host.nativeElement);

    this.io = new IntersectionObserver((ents) => {
      this.inView = ents.some((e) => e.isIntersecting);
      this.setVisible(this.inView && document.visibilityState === 'visible');
    });
    this.io.observe(this.host.nativeElement);

    const onVis = (): void => this.setVisible(this.inView && document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    this.setupCleanups.push(() => document.removeEventListener('visibilitychange', onVis));

    if (this.gls) {
      const onLost = (e: Event): void => {
        e.preventDefault();
        this.lost = true;
      };
      const onRestored = (): void => {
        if (!this.lost) return;
        this.lost = false;
        this.gls = createGL(this.canvas);
        this.texW = 0;
        this.resize();
        this.kick();
      };
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      this.setupCleanups.push(() => {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
      });
    }

    const fonts = (document as unknown as { fonts?: FontFaceSet }).fonts;
    const repaint = (): void => {
      if (this.disposed) return;
      this.texW = 0;
      this.resize();
      this.draw(performance.now() / 1000);
    };
    fonts?.addEventListener?.('loadingdone', repaint);
    this.setupCleanups.push(() => fonts?.removeEventListener?.('loadingdone', repaint));

    this.draw(t0);
    this.kick();
  }

  private teardown(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro?.disconnect();
    this.io?.disconnect();
    this.ro = undefined;
    this.io = undefined;
    this.setupCleanups.forEach((f) => f());
    this.setupCleanups = [];
    if (this.gls) {
      this.gls.gl.deleteTexture(this.gls.tex);
      this.gls.gl.deleteProgram(this.gls.prog);
      this.gls = null;
    }
  }

  /** Lắng nghe gắn một lần trên thẻ host, chạy ngoài NgZone để kéo thả không kích hoạt change detection. */
  private attachBaseListeners(): void {
    const el = this.host.nativeElement;
    const down = (e: Event): void => this.onPointerDown(e as PointerEvent);
    const move = (e: Event): void => this.onPointerMove(e as PointerEvent);
    const up = (e: Event): void => this.onPointerUp(e as PointerEvent);
    const key = (e: Event): void => this.onKeyDown(e as KeyboardEvent);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', key);
    this.baseCleanups.push(() => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('keydown', key);
    });
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const on = (): void => {
        this.reduced = mq.matches;
        this.refresh();
      };
      this.reduced = mq.matches;
      mq.addEventListener?.('change', on);
      this.baseCleanups.push(() => mq.removeEventListener?.('change', on));
    }
  }

  private refresh(): void {
    if (this.disposed) return;
    if (this.seconds !== undefined) this.draw(performance.now() / 1000);
    else this.kick();
  }

  /* ---------------- dựng hình ---------------- */

  private paintAll(w: number): void {
    this.cardCanvases = this.list.map((card) => {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = Math.round((w * CH) / CW);
      paintCard(cv, card, this.font);
      return cv;
    });
    this.texW = w;
    if (this.gls) uploadCards(this.gls, this.cardCanvases);
  }

  private resize(): void {
    const r = this.host.nativeElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.max(2, Math.round(r.width * dpr));
    this.H = Math.max(2, Math.round(r.height * dpr));
    if (this.canvas.width !== this.W) this.canvas.width = this.W;
    if (this.canvas.height !== this.H) this.canvas.height = this.H;
    // sân khấu 720 đơn vị lấp đầy chiều rộng; hộp thấp và rộng thì thu nhỏ để thẻ luôn vừa chiều cao
    this.unit = Math.min(this.W / 720, this.H / 440);
    const want = Math.min(1024, Math.max(256, Math.round(CW * this.unit * 1.25)));
    if (want !== this.texW) this.paintAll(want);
  }

  private poseSet(P: number): PosedCard[] {
    const N = this.N;
    const ids = Array.from({ length: N }, (_, c) => ({ c, q: mod(c - P + N / 2, N) - N / 2 }))
      .sort((a, b) => Math.abs(a.q) - Math.abs(b.q))
      .slice(0, 4);
    return ids.map(({ c, q }) =>
      Math.abs(q) > 2.05 ? { pose: [0, 0, 0] as Pose, layer: -1 } : { pose: poseAt(q), layer: c },
    );
  }

  private progressAt(now: number): { P: number; Pb: number; mix: number } {
    const L = this.live;
    if (this.seconds !== undefined) {
      if (this.reduced) {
        const k = this.seconds < LEAD ? 0 : Math.floor((this.seconds - LEAD) / this.gap) + 1;
        return { P: this.startIdx + k * this.stepN, Pb: 0, mix: 0 };
      }
      return { P: autoplayProgress(this.seconds, this.startIdx, this.stepN, this.gap), Pb: 0, mix: 0 };
    }
    if (L.mode === 'spin') {
      const f = (now - L.t0) * 30;
      L.P = L.from + (L.to - L.from) * spinN(f, L.n);
      if (f >= L.n) L.mode = 'rest';
    } else if (L.mode === 'spring') {
      const dt = Math.min(0.034, Math.max(0, now - L.lastT));
      L.lastT = now;
      const sub = 4;
      for (let i = 0; i < sub; i++) {
        const acc = -60 * (L.P - L.to) - 13 * L.v;
        L.v += (acc * dt) / sub;
        L.P += (L.v * dt) / sub;
      }
      if (Math.abs(L.P - L.to) < 4e-4 && Math.abs(L.v) < 3e-3) {
        L.P = L.to;
        L.v = 0;
        L.mode = 'rest';
      }
    } else if (L.mode === 'fade') {
      const m = Math.min(1, (now - L.fadeT0) / 0.45);
      if (m >= 1) L.mode = 'rest';
      return { P: L.P, Pb: L.fadeFrom, mix: 1 - m * m * (3 - 2 * m) };
    }
    return { P: L.P, Pb: 0, mix: 0 };
  }

  private fill(set: PosedCard[], off: number): void {
    set.forEach((s, i) => {
      const j = off + i;
      this.poseArr[j * 4] = s.pose[0];
      this.poseArr[j * 4 + 1] = s.pose[1];
      this.poseArr[j * 4 + 2] = s.pose[2];
      this.poseArr[j * 4 + 3] = s.layer;
      const gc: number[] = s.layer >= 0 ? this.glowCols[s.layer] : [255, 255, 255];
      this.glowArr[j * 3] = gc[0] / 255;
      this.glowArr[j * 3 + 1] = gc[1] / 255;
      this.glowArr[j * 3 + 2] = gc[2] / 255;
      const gs = s.layer >= 0 ? glowShape(s.pose) : [0, 1, 0];
      this.shapeArr[j * 3] = gs[0];
      this.shapeArr[j * 3 + 1] = gs[1];
      this.shapeArr[j * 3 + 2] = gs[2];
    });
  }

  private draw(now: number): void {
    if (this.disposed) return;
    const { P, Pb, mix } = this.progressAt(now);
    const setA = this.poseSet(P);
    const { W, H, unit, bg } = this;
    if (this.gls) {
      const { gl, prog, loc } = this.gls;
      gl.viewport(0, 0, W, H);
      gl.useProgram(prog);
      this.fill(setA, 0);
      if (mix > 0) this.fill(this.poseSet(Pb), 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.gls.tex);
      gl.uniform1i(loc.uTex, 0);
      gl.uniform2f(loc.uRes, W, H);
      gl.uniform1f(loc.uUnit, unit);
      gl.uniform4fv(loc.uPose, this.poseArr);
      gl.uniform3fv(loc.uGlowCol, this.glowArr);
      gl.uniform3fv(loc.uGlowShape, this.shapeArr);
      gl.uniform3f(loc.uBg, bg[0] / 255, bg[1] / 255, bg[2] / 255);
      gl.uniform1f(loc.uWarp, Math.max(0, Math.min(1, this.warp)));
      gl.uniform1f(loc.uMix, mix);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else if (this.ctx2d) {
      const css = `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`;
      drawFallback(this.ctx2d, W, H, unit, setA, this.cardCanvases, css, this.glowCols);
      if (mix > 0) {
        this.ctx2d.globalAlpha = mix;
        drawFallback(this.ctx2d, W, H, unit, this.poseSet(Pb), this.cardCanvases, css, this.glowCols);
        this.ctx2d.globalAlpha = 1;
      }
    }
  }

  private readonly loop = (): void => {
    this.raf = 0;
    const L = this.live;
    if (this.disposed || !L.visible) return;
    const now = performance.now() / 1000;
    if (this.seconds === undefined && this.autoplay && L.mode !== 'drag' && L.mode !== 'spring' && now >= L.nextAuto) {
      L.nextAuto = Math.max(L.nextAuto + this.gap, now + this.gap * 0.5);
      L.autoPending = true;
      this.request(this.lastIndex + this.stepN);
    }
    this.draw(now);
    const busy = this.seconds === undefined && (L.mode !== 'rest' || this.autoplay);
    if (busy && !this.raf) this.raf = requestAnimationFrame(this.loop);
  };

  private kick(): void {
    if (!this.raf && !this.disposed && this.live.visible) this.raf = requestAnimationFrame(this.loop);
  }

  private setVisible(vis: boolean): void {
    const L = this.live;
    const now = performance.now() / 1000;
    if (vis === L.visible) return;
    if (!vis) L.hiddenAt = now;
    else {
      const dt = now - L.hiddenAt;
      L.t0 += dt;
      L.fadeT0 += dt;
      L.nextAuto += dt;
      L.lastT = now;
    }
    L.visible = vis;
    if (vis) this.kick();
  }

  /* ---------------- tương tác ---------------- */

  private onPointerDown(e: PointerEvent): void {
    if (this.seconds !== undefined || e.button > 0) return;
    const L = this.live;
    this.host.nativeElement.setPointerCapture?.(e.pointerId);
    L.mode = 'drag';
    L.dragX = e.clientX;
    L.downX = e.clientX;
    L.dragP = L.P;
    L.v = 0;
    L.moved = false;
    L.lastT = performance.now() / 1000;
    this.kick();
  }

  private onPointerMove(e: PointerEvent): void {
    const L = this.live;
    if (L.mode !== 'drag') return;
    const r = this.host.nativeElement.getBoundingClientRect();
    const unitCss = Math.min(r.width / 720, r.height / 440);
    const now = performance.now() / 1000;
    const P = L.dragP - (e.clientX - L.dragX) / (unitCss * 300);
    const dt = Math.max(1 / 240, now - L.lastT);
    L.v = 0.6 * L.v + 0.4 * ((P - L.P) / dt);
    L.P = P;
    L.lastT = now;
    if (Math.abs(e.clientX - L.downX) > 5) L.moved = true;
    this.draw(now);
  }

  private onPointerUp(e: PointerEvent): void {
    const L = this.live;
    if (L.mode !== 'drag') return;
    const now = performance.now() / 1000;
    L.nextAuto = now + this.gap;
    if (!L.moved) {
      L.mode = 'rest';
      const r = this.host.nativeElement.getBoundingClientRect();
      const u = (e.clientX - r.left - r.width / 2) / Math.min(r.width / 720, r.height / 440);
      if (u > 168) this.request(this.lastIndex + 1);
      else if (u < -168) this.request(this.lastIndex - 1);
      return;
    }
    if (now - L.lastT > 0.08) L.v = 0;
    const target = Math.round(L.P + L.v * 0.16);
    const from = Math.round(L.dragP - DRIFT);
    L.to = target;
    L.mode = 'spring';
    L.lastT = now;
    const next = this.lastIndex + (target - from);
    if (next !== this.lastIndex) {
      this.lastIndex = next;
      this.emitIndex(next);
      if (!this.controlled) this.inner = next;
      this.updateAnnouncement();
    }
    this.kick();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    this.request(this.lastIndex + (e.key === 'ArrowRight' ? 1 : -1));
  }
}
