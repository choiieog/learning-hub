import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  NgZone,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';

interface Star {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Vận tốc nền (các sao quay về vận tốc này sau khi bị "bắn" ra). */
  bx: number;
  by: number;
  radius: number;
  /** Vị trí đích trong chữ/logo (NaN = không thuộc chữ). */
  tx: number;
  ty: number;
  hasTarget: boolean;
  /** Sao chỉ tồn tại trong lúc tạo chữ, sẽ mờ dần rồi biến mất khi tản ra. */
  temp: boolean;
  /** Độ sáng hiện tại (0..1), tính lại mỗi khung. */
  a: number;
}

const RELEASE_MS = 1700; // thời gian tản ra
const START_DELAY_MS = 250;
const MAX_TARGET_POINTS = 480;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * "Chòm sao": các điểm sáng trôi chậm, nối dây khi lại gần nhau, bị hút nhẹ về phía chuột.
 * Khi mới hiện, các sao bay vào xếp thành logo + chữ (mặc định "LEARNING HUB"),
 * giữ một lúc rồi tản ra thành chòm sao tự do.
 * Đặt vào container có `position: relative` (hoặc dùng class `absolute inset-0`).
 */
@Component({
  selector: 'app-constellation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<canvas #canvas [style.opacity]="safeOpacity()" aria-hidden="true"></canvas>`,
  styles: `
    :host {
      display: block;
      overflow: hidden;
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  `,
})
export class Constellation {
  /** Màu điểm sáng và dây nối. */
  readonly color = input('#8fc4c8');
  readonly speed = input(1);
  readonly size = input(1);
  readonly length = input(1);
  readonly density = input(1);
  readonly strokeWidth = input(1);
  readonly opacity = input(1);

  /** Chữ mà các sao xếp thành lúc mới vào. Để rỗng hoặc `intro=false` để tắt. */
  readonly text = input('LEARNING HUB');
  /** Vẽ thêm mark logo (chữ L + chấm) phía trên chữ. */
  readonly showMark = input(true);
  /** Bật/tắt màn xếp chữ lúc đầu. */
  readonly intro = input(true);
  /** Thời gian các sao bay vào để ghép thành chữ (ms). */
  readonly formMs = input(4200);
  /** Thời gian giữ nguyên chữ (ms) trước khi tản ra. */
  readonly holdMs = input(2600);

  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  private readonly safeSpeed = computed(() => clamp(this.speed(), 0, 3));
  private readonly safeSize = computed(() => clamp(this.size(), 0.05, 20));
  private readonly safeLength = computed(() => clamp(this.length(), 0.35, 2.5));
  private readonly safeDensity = computed(() => clamp(this.density(), 0.25, 2.5));
  private readonly safeStroke = computed(() => clamp(this.strokeWidth(), 0.25, 8));
  protected readonly safeOpacity = computed(() => clamp(this.opacity(), 0.05, 1));

  private ctx!: CanvasRenderingContext2D;
  private stars: Star[] = [];
  private width = 0;
  private height = 0;
  private pointer = { x: -1000, y: -1000 };
  private rafId = 0;
  private lastTs = 0;
  private virtualTime = 0;
  private elapsed = 0;
  private reducedMotion = false;
  private ready = false;

  private introActive = false;
  private released = false;
  private introDone = false;
  private formLink = 12;

  constructor() {
    // Đổi mật độ / chữ -> dựng lại sao
    effect(() => {
      this.safeDensity();
      this.text();
      this.showMark();
      this.intro();
      if (this.ready) this.initStars();
    });

    // Chế độ giảm chuyển động không có vòng lặp -> vẽ lại 1 khung khi thông số đổi
    effect(() => {
      this.color();
      this.safeSize();
      this.safeLength();
      this.safeStroke();
      if (this.ready && this.reducedMotion) this.draw(0, 0);
    });

    afterNextRender(() => {
      const el = this.host.nativeElement;
      const canvas = this.canvasRef().nativeElement;
      this.ctx = canvas.getContext('2d')!;
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      let destroyed = false;
      let cleanup = () => {};
      this.destroyRef.onDestroy(() => {
        destroyed = true;
        cleanup();
      });

      // Đợi font tải xong để chữ lấy mẫu đúng kiểu chữ của trang
      const fontsReady: Promise<unknown> = document.fonts?.ready ?? Promise.resolve();
      fontsReady.then(() => {
        if (destroyed) return;

        this.resize();
        this.initStars();
        this.ready = true;

        this.zone.runOutsideAngular(() => {
          const resizeObserver = new ResizeObserver(() => {
            this.resize();
            this.initStars();
            if (this.reducedMotion) this.draw(0, 0);
          });
          resizeObserver.observe(el);

          // Nghe trên window để vẫn hút chuột khi con trỏ đi qua logo phủ lên
          const onMove = (e: MouseEvent) => {
            const rect = el.getBoundingClientRect();
            this.pointer.x = e.clientX - rect.left;
            this.pointer.y = e.clientY - rect.top;
          };
          const onLeave = () => {
            this.pointer.x = -1000;
            this.pointer.y = -1000;
          };
          window.addEventListener('mousemove', onMove, { passive: true });
          document.addEventListener('mouseleave', onLeave);

          if (this.reducedMotion) this.draw(0, 0);
          else this.rafId = requestAnimationFrame(this.loop);

          cleanup = () => {
            cancelAnimationFrame(this.rafId);
            resizeObserver.disconnect();
            window.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseleave', onLeave);
          };
        });
      });
    });
  }

  private resize() {
    const canvas = this.canvasRef().nativeElement;
    const rect = this.host.nativeElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    canvas.width = Math.floor(this.width * dpr);
    canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Vẽ bố cục lên canvas ẩn rồi lấy mẫu các điểm làm vị trí đích cho sao.
   * Bố cục: ô 1 (trên, rộng) = từ đầu; ô 2 (dưới trái) = logo; ô 3 (dưới phải) = các từ còn lại.
   */
  private buildTargets(): { x: number; y: number }[] {
    const text = this.text().trim().toUpperCase();
    if (!this.intro() || !text || this.reducedMotion || this.introDone) return [];

    const w = Math.ceil(this.width);
    const h = Math.ceil(this.height);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const c = off.getContext('2d', { willReadFrequently: true });
    if (!c) return [];

    const family = getComputedStyle(this.host.nativeElement).fontFamily || 'sans-serif';
    const CAP = 0.72; // chiều cao chữ hoa ≈ 0.72 × cỡ chữ
    const setFont = (px: number) => {
      c.font = `700 ${px}px ${family}`;
      (c as unknown as { letterSpacing: string }).letterSpacing = `${(px * 0.06).toFixed(1)}px`;
    };

    // Các ô theo tỉ lệ panel
    type Box = { x: number; y: number; w: number; h: number };
    const box = (x: number, y: number, bw: number, bh: number): Box => ({
      x: x * w,
      y: y * h,
      w: bw * w,
      h: bh * h,
    });

    const words = text.split(/\s+/);
    const first = words[0];
    const rest = words.slice(1).join(' ');
    const mark = this.showMark();

    let topBox: Box;
    let logoBox: Box | null = null;
    let bottomBox: Box | null = null;

    if (!rest) {
      topBox = box(0.076, 0.35, 0.851, 0.3);
    } else {
      topBox = box(0.076, 0.2, 0.851, 0.318);
      if (mark) {
        logoBox = box(0.082, 0.605, 0.252, 0.268);
        bottomBox = box(0.379, 0.604, 0.55, 0.271);
      } else {
        bottomBox = box(0.076, 0.604, 0.851, 0.271);
      }
    }

    // Chọn cỡ chữ lớn nhất vừa khít ô
    const fitSize = (word: string, b: Box) => {
      let fs = b.h / CAP;
      setFont(fs);
      const m = c.measureText(word).width;
      if (m > b.w) {
        fs *= b.w / m;
        setFont(fs);
      }
      return fs;
    };

    c.fillStyle = '#000';
    c.strokeStyle = '#000';
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';

    const drawWord = (word: string, b: Box, fs: number) => {
      setFont(fs);
      c.lineWidth = fs * 0.03; // làm nét dày hơn một chút để lấy mẫu đủ điểm
      const x = b.x + b.w / 2;
      const y = b.y + b.h / 2 + (fs * CAP) / 2;
      c.fillText(word, x, y);
      c.strokeText(word, x, y);
    };

    drawWord(first, topBox, fitSize(first, topBox));

    let rowCapH = 0;
    if (bottomBox && rest) {
      const fs = fitSize(rest, bottomBox);
      rowCapH = fs * CAP;
      drawWord(rest, bottomBox, fs);
    }

    if (logoBox) {
      // Mark logo (viewBox 64×64): thanh dọc + chân ngang + chấm, bbox ≈ 26×36
      const markH = Math.min(rowCapH || logoBox.h, logoBox.h, (logoBox.w * 36) / 26);
      const s = markH / 36;
      const cx = logoBox.x + logoBox.w / 2;
      const cy = logoBox.y + logoBox.h / 2;
      c.setTransform(s, 0, 0, s, cx - 33 * s, cy - 32 * s);
      c.beginPath();
      c.roundRect(20, 14, 10, 36, 5);
      c.roundRect(20, 40, 26, 10, 5);
      c.moveTo(45.5, 22);
      c.arc(40, 22, 5.5, 0, Math.PI * 2);
      c.fill();
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    const data = c.getImageData(0, 0, w, h).data;
    let step = 8;
    let pts: { x: number; y: number }[] = [];

    for (let attempt = 0; attempt < 24; attempt++) {
      pts = [];
      const rowGap = step * 0.9;
      let row = 0;
      for (let y = 0; y < h; y += rowGap, row++) {
        const shift = row % 2 ? step / 2 : 0;
        for (let x = shift; x < w; x += step) {
          const idx = (Math.floor(y) * w + Math.floor(x)) * 4 + 3;
          if (data[idx] > 128) {
            pts.push({
              x: x + (Math.random() - 0.5) * step * 0.3,
              y: y + (Math.random() - 0.5) * step * 0.3,
            });
          }
        }
      }
      if (pts.length <= MAX_TARGET_POINTS) break;
      step *= 1.1;
    }

    this.formLink = step * 1.45;
    return pts;
  }

  private initStars() {
    const base = clamp(
      Math.round(((this.width * this.height) / 15000) * this.safeDensity()),
      12,
      240,
    );

    const targets = this.buildTargets();
    for (let i = targets.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [targets[i], targets[j]] = [targets[j], targets[i]];
    }

    const count = Math.max(base, targets.length);
    this.stars = Array.from({ length: count }, (_, i) => {
      const bx = (Math.random() - 0.5) * 0.3;
      const by = (Math.random() - 0.5) * 0.3;
      const target = targets[i];
      return {
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: bx,
        vy: by,
        bx,
        by,
        radius: Math.random() * 2.4 + 1.8,
        tx: target?.x ?? NaN,
        ty: target?.y ?? NaN,
        hasTarget: !!target,
        temp: !!target && i >= base,
        a: 1,
      };
    });

    this.introActive = targets.length > 0;
    this.released = false;
    this.elapsed = 0;
  }

  private readonly loop = (ts: number) => {
    const dt = this.lastTs ? Math.min(ts - this.lastTs, 64) : 16;
    this.lastTs = ts;
    this.elapsed += dt;
    this.virtualTime += dt * this.safeSpeed();
    this.draw(this.virtualTime, dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private draw(time: number, dt: number) {
    const { ctx, width, height, pointer } = this;
    const baseLink = 160 * this.safeLength();
    const speed = this.reducedMotion ? 0 : this.safeSpeed();
    const sizeMul = this.safeSize();
    const color = this.color();

    // ---- Tiến trình xếp chữ ----
    let f = 0; // 0 = tự do, 1 = đã thành chữ
    let attracting = false;
    let releaseP = 0;

    if (this.introActive) {
      const t = this.elapsed - START_DELAY_MS;
      const formMs = Math.max(500, this.formMs());
      const formEnd = formMs + this.holdMs();

      if (t > 0 && t < formMs) {
        f = easeInOut(t / formMs);
        attracting = true;
      } else if (t >= formMs && t < formEnd) {
        f = 1;
        attracting = true;
      } else if (t >= formEnd) {
        if (!this.released) {
          this.released = true;
          // Bắn các sao ra mọi hướng để chữ "nổ" thành chòm sao
          for (const s of this.stars) {
            if (!s.hasTarget) continue;
            s.vx = s.bx + (Math.random() - 0.5) * 1.6;
            s.vy = s.by + (Math.random() - 0.5) * 1.6;
          }
        }
        releaseP = Math.min(1, (t - formEnd) / RELEASE_MS);
        f = 1 - easeInOut(releaseP);
        if (releaseP >= 1) {
          this.stars = this.stars.filter((s) => !s.temp);
          for (const s of this.stars) s.hasTarget = false;
          this.introActive = false;
          this.introDone = true;
          f = 0;
        }
      }
    }

    const stars = this.stars;
    // Đang ghép chữ: chỉ nối dây giữa các sao sát nhau (tránh đám dây rối gây lag),
    // dây hiện dần khi chữ đã gần thành hình.
    const forming = this.introActive && !this.released;
    const linkF = forming ? 1 : Math.min(1, f * 3);
    const link = baseLink + (this.formLink - baseLink) * linkF;
    const lineFade = forming ? clamp((f - 0.45) / 0.55, 0, 1) : 1;
    const link2 = link * link;
    const springK = 1 - Math.exp(-dt / 260);
    const fadeTemp = 1 - easeInOut(Math.min(1, releaseP * 1.6));

    // ---- Cập nhật vị trí ----
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];

      if (attracting && s.hasTarget) {
        const jx = f >= 1 ? Math.sin(time * 0.002 + i) * 0.7 : 0;
        const jy = f >= 1 ? Math.cos(time * 0.0017 + i * 1.3) * 0.7 : 0;
        s.x += (s.tx + jx - s.x) * springK;
        s.y += (s.ty + jy - s.y) * springK;
      } else {
        s.vx += (s.bx - s.vx) * 0.03;
        s.vy += (s.by - s.vy) * 0.03;
        s.x += s.vx * speed;
        s.y += s.vy * speed;

        if (s.x < 0) {
          s.x = 0;
          s.vx = Math.abs(s.vx);
          s.bx = Math.abs(s.bx);
        } else if (s.x > width) {
          s.x = width;
          s.vx = -Math.abs(s.vx);
          s.bx = -Math.abs(s.bx);
        }
        if (s.y < 0) {
          s.y = 0;
          s.vy = Math.abs(s.vy);
          s.by = Math.abs(s.by);
        } else if (s.y > height) {
          s.y = height;
          s.vy = -Math.abs(s.vy);
          s.by = -Math.abs(s.by);
        }

        // Con trỏ hút nhẹ (yếu đi khi đang thành chữ)
        if (Math.hypot(s.x - pointer.x, s.y - pointer.y) < 220) {
          const pull = 0.005 * speed * (1 - f);
          s.x -= (s.x - pointer.x) * pull;
          s.y -= (s.y - pointer.y) * pull;
        }
      }

      // Độ sáng: sao thừa mờ dần khi tản; sao tự do mờ đi khi chữ hiện để chữ dễ đọc
      s.a = (s.temp ? fadeTemp : 1) * (s.hasTarget ? 1 : 1 - 0.6 * f);
    }

    // ---- Vẽ ----
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = this.safeStroke();

    // Gom dây theo nhóm độ sáng để vẽ ít lệnh stroke hơn (nhẹ hơn khi có nhiều sao)
    const BUCKETS = 6;
    const paths: Path2D[] = Array.from({ length: BUCKETS }, () => new Path2D());
    const used: boolean[] = new Array(BUCKETS).fill(false);
    for (let i = 0; lineFade > 0 && i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const dx = stars[i].x - stars[j].x;
        const dy = stars[i].y - stars[j].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < link2) {
          const d = Math.sqrt(d2);
          const alpha =
            (0.1 + (1 - d / link) * 0.42) * Math.min(stars[i].a, stars[j].a) * lineFade;
          if (alpha < 0.02) continue;
          const b = Math.min(BUCKETS - 1, Math.floor((alpha / 0.55) * BUCKETS));
          paths[b].moveTo(stars[i].x, stars[i].y);
          paths[b].lineTo(stars[j].x, stars[j].y);
          used[b] = true;
        }
      }
    }
    for (let b = 0; b < BUCKETS; b++) {
      if (!used[b]) continue;
      ctx.globalAlpha = ((b + 0.5) / BUCKETS) * 0.55;
      ctx.stroke(paths[b]);
    }

    ctx.fillStyle = color;
    for (const s of stars) {
      if (s.a < 0.01) continue;
      const r = s.radius * sizeMul * (s.hasTarget ? 1 - 0.3 * f : 1);
      const pulse = 0.78 + Math.sin(time * 0.001 + s.x) * 0.22;

      ctx.globalAlpha = pulse * 0.22 * s.a; // quầng sáng
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = pulse * 0.9 * s.a; // lõi
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}