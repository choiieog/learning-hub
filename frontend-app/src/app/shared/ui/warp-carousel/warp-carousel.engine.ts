/**
 * Lõi dựng hình của Warp Carousel (không phụ thuộc Angular):
 * hình học vòng quay, đường cong quay, vẽ thẻ lên canvas 2D, shader WebGL2 và đường lui canvas 2D.
 *
 * Gốc: "Warp Carousel" của Louis Studios (bản React), đã port sang TypeScript thuần.
 */
import { WarpCard } from './warp-carousel.data';

/* ------------------------------------------------------------------ */
/* Hình học: đo từ bản gốc và khớp từng khung hình.                    */
/* Đơn vị sân khấu: rộng 720 đơn vị; một thẻ là 256 x 320.             */
/* ------------------------------------------------------------------ */

export const CW = 256;
export const CH = 320;
export const CR = 10;
export const FOCAL = 734.103;

const G = {
  qA: 0.46401,
  XLA: 165.774,
  zA: 35.354,
  psiA: 1.44638,
  a1: 1.31454,
  a2: 1.10948,
  qB: 0.74999,
  XB: 204.525,
  ZB: 355.405,
  bB: 0.69311,
  bE: 0.04614,
  vC: 203.134,
  aC: 229.26,
  kB: 0.01087,
  bP: 0.99129,
  qPR: 1.01828,
  bPL: 1.0092,
  qPL: 1.07139,
};

export type Pose = [number, number, number];

export const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Tư thế của thẻ ở độ lệch q (0 phía trước, +1 bên phải, -1 bên trái): tâm x, độ sâu sau mặt phẳng trước, góc xoay. */
export function poseAt(q0: number): Pose {
  let q = q0;
  if (Math.abs(q) < 1) q -= G.kB * Math.sin(Math.PI * q) ** 2;
  const s = q < 0 ? -1 : 1;
  const a = Math.abs(q);
  const half = CW / 2;
  if (a <= G.qA) {
    const t = a / G.qA;
    const xl = -half + (G.XLA + half) * Math.pow(t, G.a1);
    const zl = G.zA * t ** 4;
    const psi = G.psiA * Math.pow(t, G.a2);
    return [s * (xl + half * Math.cos(psi)), zl + half * Math.sin(psi), s * psi];
  }
  const dXL = ((G.XLA + half) * G.a1) / G.qA;
  const dZL = (G.zA * 4) / G.qA;
  const dps = (G.psiA * G.a2) / G.qA;
  // bản lề (cạnh xa tâm)
  let Hx: number;
  let Hz: number;
  if (a <= G.qB) {
    const L = G.qB - G.qA;
    const t = (a - G.qA) / L;
    const hx = G.XLA + CW * Math.cos(G.psiA);
    const hz = G.zA + CW * Math.sin(G.psiA);
    const dhx = dXL - CW * Math.sin(G.psiA) * dps;
    const dhz = dZL + CW * Math.cos(G.psiA) * dps;
    const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
    const h10 = t ** 3 - 2 * t ** 2 + t;
    const h01 = -2 * t ** 3 + 3 * t ** 2;
    const h11 = t ** 3 - t ** 2;
    Hx = h00 * hx + h10 * L * dhx * G.bB + h01 * G.XB + h11 * L * G.vC * G.bE;
    Hz = h00 * hz + h10 * L * dhz * G.bB + h01 * G.ZB;
  } else {
    const d = a - G.qB;
    Hx = G.XB + G.vC * d + G.aC * d * d;
    Hz = G.ZB;
  }
  // góc xoay hoàn tất muộn hơn ở phía đi ra, như bản gốc
  const qP = s < 0 ? G.qPL : G.qPR;
  const bP = s < 0 ? G.bPL : G.bP;
  const LP = qP - G.qA;
  const tp = Math.min(1, (a - G.qA) / LP);
  const psi =
    (2 * tp ** 3 - 3 * tp ** 2 + 1) * G.psiA +
    (tp ** 3 - 2 * tp ** 2 + tp) * LP * dps * bP +
    (-2 * tp ** 3 + 3 * tp ** 2) * Math.PI;
  return [s * (Hx - half * Math.cos(psi)), Hz - half * Math.sin(psi), s * psi];
}

/* ------------------------------------------------------------------ */
/* Đường cong quay: tiến độ vòng quay trong một bước autoplay,         */
/* tính theo khung hình tham chiếu (30 fps).                           */
/* ------------------------------------------------------------------ */

const TK = [0, 3, 6, 8, 10, 11, 12, 13, 14, 16, 18, 21, 25, 30, 36, 45, 55, 70, 88, 110];
const TB = [
  0, 0.02175, 0.12069, 0.22549, 0.35493, 0.43254, 0.51436, 0.5952, 0.6751, 0.83199, 0.9709, 1.12669, 1.27958, 1.40975,
  1.53561, 1.68385, 1.79183, 1.89191, 1.95233, 2,
];

/** Vòng quay vẫn trôi thêm một chút qua điểm nghỉ trước khi lần quay kế tiếp bắt đầu. */
export const DRIFT = 0.06511;
/** Vị trí khung hình 1 của bản gốc bên trong một bước, tính theo khung. */
export const REST_PHASE = 81.828;
export const STEP_FRAMES = 110;
export const LEAD = (STEP_FRAMES - REST_PHASE) / 30;

const SLOPES: number[] = (() => {
  const n = TK.length;
  const h = TK.slice(1).map((x, i) => x - TK[i]);
  const dl = h.map((hi, i) => (TB[i + 1] - TB[i]) / hi);
  const d: number[] = new Array(n).fill(0);
  for (let k = 1; k < n - 1; k++) {
    if (dl[k - 1] * dl[k] <= 0) d[k] = 0;
    else {
      const w1 = 2 * h[k] + h[k - 1];
      const w2 = h[k] + 2 * h[k - 1];
      d[k] = (w1 + w2) / (w1 / dl[k - 1] + w2 / dl[k]);
    }
  }
  const v = (dl[0] + dl[n - 2]) / 2;
  d[0] = v;
  d[n - 1] = v;
  return d;
})();

/** Đường cong quay chuẩn hoá trên 110 khung: 0 lúc đầu, 1 lúc cuối, có đoạn trôi chậm ở hai đầu. */
export function spin(frames: number): number {
  if (frames <= 0) return 0;
  if (frames >= STEP_FRAMES) return 1;
  let i = 0;
  while (i < TK.length - 2 && frames > TK[i + 1]) i++;
  const h = TK[i + 1] - TK[i];
  const t = (frames - TK[i]) / h;
  const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
  const h10 = t ** 3 - 2 * t ** 2 + t;
  const h01 = -2 * t ** 3 + 3 * t ** 2;
  const h11 = t ** 3 - t ** 2;
  return (h00 * TB[i] + h10 * h * SLOPES[i] + h01 * TB[i + 1] + h11 * h * SLOPES[i + 1]) / 2;
}

/** Đường cong quay khớp vào `n` khung: phần nhanh giữ nguyên nhịp, chỉ phần đuôi chậm bị kéo dãn. */
export function spinN(frames: number, n: number): number {
  if (n <= STEP_FRAMES + 0.5) return spin((frames * STEP_FRAMES) / Math.max(1, n));
  const knee = 80;
  if (frames <= knee) return spin(frames);
  return spin(knee + ((frames - knee) * (STEP_FRAMES - knee)) / (n - knee));
}

/** Tiến độ vòng quay khi autoplay thuần tại thời điểm t (giây) sau khi mount, bắt đầu từ thẻ `start`. */
export function autoplayProgress(t: number, start: number, step: number, interval: number): number {
  if (t < LEAD) return start - step + DRIFT + step * spin(REST_PHASE + t * 30);
  const k = Math.floor((t - LEAD) / interval);
  const tau = (t - LEAD - k * interval) * 30;
  return start + k * step + DRIFT + step * spinN(tau, interval * 30);
}

/* ------------------------------------------------------------------ */
/* Hàm hỗ trợ màu                                                      */
/* ------------------------------------------------------------------ */

export type RGB = [number, number, number];

export function parseColor(c: string, fallback: RGB = [0, 0, 0]): RGB {
  const s = (c || '').trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4)
      h = h
        .split('')
        .map((x) => x + x)
        .join('');
    const n = parseInt(h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1]
      .split(/[ ,/]+/)
      .filter(Boolean)
      .map((x) => parseFloat(x));
    return [p[0] || 0, p[1] || 0, p[2] || 0];
  }
  if (typeof document !== 'undefined' && s) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const cx = cv.getContext('2d');
    if (cx) {
      cx.fillStyle = s;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    }
  }
  return fallback;
}

function rgba(c: RGB, a: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
}

/* ------------------------------------------------------------------ */
/* Vẽ thẻ                                                              */
/* ------------------------------------------------------------------ */

function bspline(t: number, out: number[]): void {
  const it = 1 - t;
  out[0] = (it * it * it) / 6;
  out[1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  out[2] = (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6;
  out[3] = (t * t * t) / 6;
}

function meshGrid(mesh: string[] | undefined): RGB[] {
  const fallback = ['#1d1d3a', '#3b2f8f', '#2a6fd6', '#0d0d24'];
  const src = mesh && mesh.length ? mesh : fallback;
  const cols = src.map((c) => parseColor(c));
  const out: RGB[] = [];
  for (let j = 0; j < 7; j++)
    for (let i = 0; i < 6; i++) {
      if (cols.length === 42) out.push(cols[j * 6 + i]);
      else {
        const k = Math.min(cols.length - 1, Math.round(((j * 6 + i) / 41) * (cols.length - 1)));
        out.push(cols[k]);
      }
    }
  return out;
}

function paintMesh(ctx: CanvasRenderingContext2D, w: number, h: number, mesh: string[] | undefined): void {
  const grid = meshGrid(mesh);
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const wx = new Float32Array(w * 4);
  const ix = new Int32Array(w * 4);
  const tmp = [0, 0, 0, 0];
  for (let x = 0; x < w; x++) {
    const u = ((x + 0.5) / w) * 5;
    const i = Math.floor(u);
    bspline(u - i, tmp);
    for (let k = 0; k < 4; k++) {
      wx[x * 4 + k] = tmp[k];
      ix[x * 4 + k] = Math.min(5, Math.max(0, i - 1 + k));
    }
  }
  const row = new Float32Array(6 * 3);
  let seed = 1234567;
  for (let y = 0; y < h; y++) {
    const v = ((y + 0.5) / h) * 6;
    const j = Math.floor(v);
    bspline(v - j, tmp);
    row.fill(0);
    for (let k = 0; k < 4; k++) {
      const jj = Math.min(6, Math.max(0, j - 1 + k));
      const wy = tmp[k];
      for (let i = 0; i < 6; i++) {
        const c = grid[jj * 6 + i];
        row[i * 3] += c[0] * wy;
        row[i * 3 + 1] += c[1] * wy;
        row[i * 3 + 2] += c[2] * wy;
      }
    }
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < 4; k++) {
        const wgt = wx[x * 4 + k];
        const i3 = ix[x * 4 + k] * 3;
        r += row[i3] * wgt;
        g += row[i3 + 1] * wgt;
        b += row[i3 + 2] * wgt;
      }
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const n = (seed / 0x7fffffff - 0.5) * 1.6;
      const o = (y * w + x) * 4;
      d[o] = r + n;
      d[o + 1] = g + n;
      d[o + 2] = b + n;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function fontStr(weight: number, px: number, family: string): string {
  return `${weight} ${px}px ${family}`;
}

/** Cỡ chữ để chiều cao chữ số bằng `cap` pixel. */
function sizeForCap(ctx: CanvasRenderingContext2D, weight: number, family: string, cap: number, sample = '0'): number {
  ctx.font = fontStr(weight, 100, family);
  const m = ctx.measureText(sample);
  const asc = m.actualBoundingBoxAscent || 71;
  return (cap / asc) * 100;
}

/** Đường bo góc dùng cung tròn, không phụ thuộc ctx.roundRect. */
function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/**
 * Biểu tượng tệp ở góc dưới phải: trang giấy gập góc, dải nhãn trắng mang phần mở rộng (PDF, DOCX, PPTX)
 * theo kiểu biểu tượng tệp Office/Acrobat.
 */
function paintFileBadge(ctx: CanvasRenderingContext2D, card: WarpCard, family: string): void {
  if (!card.badge) return;
  const white: RGB = [255, 255, 255];
  const ink = parseColor(card.badgeInk || card.accent || '#d40e00');
  const x = 203;
  const y = 260;
  const w = 34;
  const h = 40;
  const fold = 10;
  const r = 3;
  ctx.save();
  // thân trang, cắt chéo góc trên phải
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - fold, y);
  ctx.lineTo(x + w, y + fold);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
  ctx.fillStyle = rgba(white, 0.16);
  ctx.fill();
  ctx.strokeStyle = rgba(white, 0.78);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // phần gập
  ctx.beginPath();
  ctx.moveTo(x + w - fold, y);
  ctx.lineTo(x + w - fold, y + fold);
  ctx.lineTo(x + w, y + fold);
  ctx.closePath();
  ctx.fillStyle = rgba(white, 0.38);
  ctx.fill();
  ctx.stroke();
  // vài dòng chữ mờ trên trang
  ctx.fillStyle = rgba(white, 0.45);
  ctx.fillRect(x + 5, y + 14, 14, 1.2);
  ctx.fillRect(x + 5, y + 18.5, 20, 1.2);
  // dải nhãn trắng mang phần mở rộng tệp
  const ly = y + h - 17;
  roundedRectPath(ctx, x - 5, ly, w + 10, 13.5, 2.5);
  ctx.fillStyle = rgba(white, 0.97);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
  ctx.shadowBlur = 3;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.fillStyle = rgba(ink, 1);
  ctx.font = fontStr(700, 7.6, family);
  ctx.textAlign = 'center';
  ctx.fillText(card.badge, x + w / 2, ly + 9.6);
  ctx.textAlign = 'left';
  ctx.restore();
}

export function paintCard(cv: HTMLCanvasElement, card: WarpCard, family: string): void {
  const w = cv.width;
  const h = cv.height;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const k = w / CW;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  paintMesh(ctx, w, h, card.mesh);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.textBaseline = 'alphabetic';
  const white: RGB = [255, 255, 255];
  const accent = parseColor(card.accent || '#ffffff');

  // tiêu đề và chân thẻ
  const small = sizeForCap(ctx, 300, family, 7.9, 'H');
  ctx.font = fontStr(300, small, family);
  ctx.fillStyle = rgba(white, 0.9);
  const lines = (card.title || '').split('\n');
  lines.slice(0, 2).forEach((ln, i) => ctx.fillText(ln, 17, 37 + i * 14));
  if (card.footer) {
    ctx.fillStyle = rgba(white, 0.88);
    ctx.fillText(card.footer, 17, 295);
  }

  // chữ số
  const big = sizeForCap(ctx, 300, family, 50);
  const unitPx = big * 0.31;
  ctx.font = fontStr(300, big, family);
  const value = card.value || '';
  const vw = ctx.measureText(value).width;
  ctx.font = fontStr(300, unitPx, family);
  const uw = card.unit ? ctx.measureText(card.unit).width + 4 : 0;
  const detail = card.detail || 'none';
  const centre = detail === 'wave' ? 112 : detail === 'cross' ? 106 : 127;
  const x0 = centre - (vw + uw) / 2 + (detail === 'cross' ? uw / 2 : 0);
  const n0 = parseColor((card.numeral && card.numeral[0]) || '#ffffff');
  const n1 = parseColor((card.numeral && card.numeral[1]) || '#ffffff');
  const grad = ctx.createLinearGradient(x0, 0, x0 + vw, 0);
  grad.addColorStop(0, rgba(n0, 1));
  grad.addColorStop(1, rgba(n1, 1));

  // hình nhỏ dưới chữ số (vẽ trước để chữ số nằm trên)
  if (detail === 'ring') {
    const cx0 = 126;
    const cy0 = 156;
    for (let i = 0; i < 132; i++) {
      const a = (i / 132) * Math.PI * 2 - Math.PI / 2;
      const seedLen = 0.5 + 0.5 * Math.sin(i * 12.9898) * Math.sin(i * 4.1414 + 1.3);
      const top = 0.5 + 0.5 * Math.cos(a + Math.PI / 2);
      const len = 4 + 4.5 * Math.abs(seedLen) + 2 * top;
      const fade = 0.22 + 0.5 * top * top;
      ctx.strokeStyle = rgba(accent, fade);
      ctx.lineWidth = 1.0 + 0.7 * top;
      const r1 = 68;
      ctx.beginPath();
      ctx.moveTo(cx0 + Math.cos(a) * r1, cy0 + Math.sin(a) * r1);
      ctx.lineTo(cx0 + Math.cos(a) * (r1 + len), cy0 + Math.sin(a) * (r1 + len));
      ctx.stroke();
    }
  } else if (detail === 'slider') {
    const pct = Math.max(0, Math.min(100, parseFloat(value) || 0)) / 100;
    const xa = 24;
    const xb = 232;
    const y = 197.5;
    const kx = xa + 4 + (xb - xa - 8) * pct * 0.86;
    const lg = ctx.createLinearGradient(xa, 0, xb, 0);
    lg.addColorStop(0, rgba(accent, 0.15));
    lg.addColorStop(Math.max(0.01, (kx - xa) / (xb - xa)), rgba(accent, 0.85));
    lg.addColorStop(1, rgba(accent, 0.35));
    ctx.fillStyle = lg;
    ctx.fillRect(xa, y - 0.6, xb - xa, 1.2);
    ctx.save();
    ctx.shadowColor = rgba(accent, 0.95);
    ctx.shadowBlur = 9 * k;
    ctx.fillStyle = rgba(white, 1);
    ctx.beginPath();
    ctx.arc(kx, y, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const lab = card.labels || [];
    const lpx = sizeForCap(ctx, 400, family, 5.2, 'H');
    ctx.font = fontStr(400, lpx, family);
    ctx.fillStyle = rgba(white, 0.6);
    if (lab[0]) ctx.fillText(lab[0], 14, 208);
    if (lab[1]) {
      ctx.textAlign = 'right';
      ctx.fillText(lab[1], 230, 208);
      ctx.textAlign = 'left';
    }
  } else if (detail === 'wave') {
    ctx.fillStyle = 'rgba(20, 0, 8, 0.32)';
    ctx.beginPath();
    ctx.arc(27, 157, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(white, 0.75);
    ctx.lineWidth = 0.9;
    const plus = (px: number, py: number, r: number): void => {
      ctx.beginPath();
      ctx.moveTo(px - r, py);
      ctx.lineTo(px + r, py);
      ctx.moveTo(px, py - r);
      ctx.lineTo(px, py + r);
      ctx.stroke();
    };
    plus(27, 157, 3);
    plus(199, 157, 3);
    for (let i = 0; i < 56; i++) {
      const x = 43 + i * 3;
      const r1 = Math.abs(Math.sin(i * 1.7 + 0.4) * Math.cos(i * 0.53));
      const hh = 1.5 + 6.5 * r1;
      const mark = i === 23;
      ctx.fillStyle = mark ? rgba(accent, 0.95) : rgba(white, 0.3);
      ctx.fillRect(x, 204 - (mark ? 8 : hh), mark ? 1.4 : 0.9, mark ? 16 : hh * 2);
    }
  } else if (detail === 'cross') {
    ctx.fillStyle = rgba(white, 0.28);
    ctx.fillRect(105.5, 66, 0.8, 182);
    ctx.fillRect(12, 156.5, 186, 0.8);
    const lab = card.labels || [];
    // chữ số mờ phía sau
    ctx.font = fontStr(300, big * 0.72, family);
    ctx.fillStyle = rgba(white, 0.07);
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.max(0, (parseFloat(value) || 0) - 8)), 106, 122);
    ctx.textAlign = 'left';
    const badge = (x: number, y: number, t: string): void => {
      ctx.fillStyle = 'rgba(10, 0, 30, 0.35)';
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(white, 0.7);
      ctx.font = fontStr(500, 4.2, family);
      ctx.textAlign = 'center';
      ctx.fillText(t, x, y + 1.5);
      ctx.textAlign = 'left';
    };
    if (lab[1]) badge(28, 137, lab[1]);
    if (lab[2]) badge(181, 170, lab[2]);
    if (lab[0]) {
      ctx.font = fontStr(400, 5.2, family);
      const tw = ctx.measureText(lab[0]).width;
      const px = 208 - tw - 10;
      ctx.fillStyle = rgba(white, 0.1);
      roundedRectPath(ctx, px, 25, tw + 10, 11, 3);
      ctx.fill();
      ctx.fillStyle = rgba(white, 0.55);
      ctx.fillText(lab[0], px + 5, 32.5);
    }
  }

  paintFileBadge(ctx, card, family);

  ctx.save();
  ctx.shadowColor = rgba(n1, 0.35);
  ctx.shadowBlur = 10 * k;
  ctx.font = fontStr(300, big, family);
  ctx.fillStyle = grad;
  ctx.fillText(value, x0, 186);
  if (card.unit) {
    ctx.font = fontStr(300, unitPx, family);
    ctx.fillStyle = rgba(n1, 1);
    ctx.fillText(card.unit, x0 + vw + 4, 186 - 50 + unitPx * 0.72);
  }
  ctx.restore();
}

/**
 * Quầng sáng một thẻ hắt lên phía trên và dưới vòng quay, dưới dạng một hình elip mềm nguyên vẹn:
 * [tâm u, nửa bề rộng, cường độ]. Được khớp moment với độ lan sáng của thẻ qua một cửa sổ cố định
 * ở giữa sân khấu, nên rơi đúng chỗ của bản gốc nhưng luôn là elip đầy đủ.
 */
export function glowShape(pose: Pose): [number, number, number] {
  const [px, pz, ps] = pose;
  const c = Math.cos(ps);
  const sn = Math.sin(ps);
  if (c <= 0.02) return [0, 1, 0];
  const A = px;
  const B = FOCAL + pz;
  const tNear = B - 0.5 * CW * Math.abs(sn);
  let m = 0;
  let mx = 0;
  let mxx = 0;
  for (let u = -360; u <= 360; u += 3) {
    const h = Math.exp(-((Math.abs(u - 9) / 138) ** 4));
    if (h < 0.003) continue;
    const k = u / 1.8 / FOCAL;
    const den = sn * k - c;
    if (Math.abs(den) < 1e-4) continue;
    const s = (A - B * k) / den;
    const t = B + s * sn;
    if (t < 4) continue;
    if ((u / 1.8 / FOCAL) * t * sn - t * c >= 0) continue;
    const dsdk = (B * c - A * sn) / (den * den);
    const soft = Math.min(Math.abs(dsdk / FOCAL) * 2.2, 40) + 0.5;
    const cov = Math.max(0, Math.min(1, (CW * 0.5 - Math.abs(s)) / soft + 0.5));
    if (cov <= 0) continue;
    const near = Math.min(1, FOCAL / t);
    const rel = Math.exp(-((Math.max(t - tNear, 0) / 36) ** 1.5));
    const w = cov * near * near * rel * c * h;
    m += w;
    mx += w * u;
    mxx += w * u * u;
  }
  if (m < 0.5) return [0, 1, 0];
  const mu = mx / m;
  const sd = Math.sqrt(Math.max(1, mxx / m - mu * mu));
  // exp(-(x/r)^4) có độ lệch chuẩn 0.581 r và diện tích 1.813 r
  const r = Math.max(6, sd / 0.581);
  return [mu, r, (m * 3) / (1.813 * r)];
}

/* ------------------------------------------------------------------ */
/* Bộ dựng WebGL2                                                      */
/* ------------------------------------------------------------------ */

const VERT = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec2 uRes;
uniform float uUnit;
uniform vec4 uPose[8];
uniform vec3 uGlowCol[8];
uniform vec3 uGlowShape[8];
uniform vec3 uBg;
uniform float uWarp;
uniform float uMix;
out vec4 outColor;

const float F = ${FOCAL.toFixed(2)};
const float CW = ${CW.toFixed(1)};
const float CH = ${CH.toFixed(1)};
const float CR = ${CR.toFixed(1)};

// horizontal lens: output |u| -> source |u|. Past the start of the flare the slope collapses and then
// turns back, so the outer flare is a hugely stretched (and folded) strip of the card just past |u| = 232
float lensH(float a){
  if (a <= 232.0) return a;
  float k[9] = float[9](232.0, 238.0, 245.0, 253.0, 262.0, 275.0, 295.0, 325.0, 360.0);
  float d[9] = float[9](1.1759, 1.0671, 1.0156, 1.0965, 0.6487, 0.2700, -0.1991, -0.4782, -0.0318);
  float s = 232.0;
  for (int i = 0; i < 8; i++){
    if (a <= k[i]) break;
    float x = min(a, k[i+1]);
    float t = (x - k[i]) / (k[i+1] - k[i]);
    s += (x - k[i]) * mix(1.0, mix(d[i], d[i+1], t * 0.5), uWarp);
  }
  if (a > 360.0) s += (a - 360.0) * mix(1.0, d[8], uWarp);
  return s;
}
float lensS(float a){
  float t = clamp((a - 262.0) / 93.0, 0.0, 2.0);
  return 1.0 + uWarp * (0.42 * pow(t, 1.5) + 0.045 * smoothstep(320.0, 360.0, a));
}

float sdRound(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// premultiplied colour of one card along a source ray
vec4 shadeCard(vec4 pose, vec2 ps, float fx, float fy, out float depth){
  depth = 1e9;
  if (pose.w < 0.0) return vec4(0.0);
  float k = ps.x / F;
  float c = cos(pose.z), sn = sin(pose.z);
  float den = sn * k - c;
  if (abs(den) < 1e-5) return vec4(0.0);
  float A = pose.x, B = F + pose.y;
  float s = (A - B * k) / den;
  float t = B + s * sn;
  if (t < 4.0) return vec4(0.0);
  float y = t * ps.y / F;
  float dsdk = (B * c - A * sn) / (den * den);
  float fs = min(abs(dsdk / F) * fx, 48.0);
  float fyc = min(t / F * fy, 48.0);
  vec2 p = vec2(s, y);
  float d = sdRound(p, vec2(CW, CH) * 0.5, CR);
  vec2 q = abs(p) - vec2(CW, CH) * 0.5 + CR;
  vec2 n = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  if (q.x > 0.0 && q.y > 0.0) n = normalize(q);
  float fp = length(vec2(fs * n.x, fyc * n.y)) + 1e-4;
  if (d > fp) return vec4(0.0);
  float cov = clamp(0.5 - d / fp, 0.0, 1.0);
  if (cov <= 0.0) return vec4(0.0);
  vec2 uv = vec2(s / CW + 0.5, 0.5 - y / CH);
  vec4 tex = textureGrad(uTex, vec3(uv, pose.w), vec2(fs / CW, 0.0), vec2(0.0, fyc / CH));
  depth = t;
  return vec4(tex.rgb, 1.0) * cov;
}

vec4 scene(vec2 ps, float fx, float fy, int base){
  vec4 col[4];
  float dep[4];
  for (int i = 0; i < 4; i++) col[i] = shadeCard(uPose[base + i], ps, fx, fy, dep[i]);
  // sort by depth (4 entries)
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++)
      if (j < 3 - i && dep[j] > dep[j+1]) {
        float td = dep[j]; dep[j] = dep[j+1]; dep[j+1] = td;
        vec4 tc = col[j]; col[j] = col[j+1]; col[j+1] = tc;
      }
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 4; i++) acc += (1.0 - acc.a) * col[i];
  return acc;
}

// the top and bottom glows: every card that faces the viewer lays one whole soft ellipse of its glow
// colour (centre, half width and strength come from glowShape on the CPU), so during a turn the bands
// slide, narrow and cross-fade colour but are never cut off
vec4 glowAt(vec2 pu, float halfH, int base){
  vec4 sum = vec4(0.0);
  // the bands sit just inside the top and bottom of a 5:4 stage; taller stages keep them near the cards
  float gH = min(halfH, 288.0);
  float dy = min(abs((gH - 11.0) - pu.y), abs(pu.y + (gH - 12.0)));
  if (dy > 40.0) return sum;
  for (int i = 0; i < 4; i++){
    vec3 sh = uGlowShape[base + i];
    if (sh.z <= 0.0) continue;
    float E = exp(-pow(abs(pu.x - sh.x) / sh.y, 4.0));
    if (E < 0.002) continue;
    float v = exp(-pow(dy / (18.5 * (0.45 + 0.55 * sqrt(E))), 3.0));
    float w = sh.z * E * v;
    sum += vec4(uGlowCol[base + i] * w, w);
  }
  return sum;
}

vec3 stage(vec2 pu, float halfH, int base){
  vec4 g = glowAt(pu, halfH, base);
  if (g.a <= 0.0) return uBg;
  float I = clamp(g.a, 0.0, 1.0);
  vec3 drop = uBg - g.rgb / g.a;
  return uBg - drop * pow(vec3(I), vec3(0.8, 1.6, 1.0)); // per-channel falloff exponents, not a colour
}

vec3 render(vec2 pu, float halfH, int base){
  // stages wider than 5:4 simply run the outermost flare column on to the edge
  float au = min(abs(pu.x), 360.0);
  float px = 1.0 / uUnit;
  vec3 bg = stage(pu, halfH, base);
  if (au < 236.0 || uWarp <= 0.0) {
    vec4 c = scene(pu, px, px, base);
    return c.rgb + (1.0 - c.a) * bg;
  }
  // flare zone: one lens sample per channel. The smear is a widened texture footprint, so it stays smooth
  // with no tap banding; vertically red is spread furthest and blue least, which gives the cyan then blue rim
  float e = 0.064 * uWarp * smoothstep(275.0, 360.0, au);
  float S0 = lensS(au);
  float sg = pu.x < 0.0 ? -1.0 : 1.0;
  float blur = 1.0 + 30.0 * pow(smoothstep(240.0, 340.0, au), 1.5) * uWarp;
  float fyb = 1.0 + 15.0 * smoothstep(280.0, 352.0, au) * uWarp;
  // the stretched outer flare reads a touch brighter, as if lit through the lens
  float gain = 1.0 + 0.17 * smoothstep(285.0, 350.0, au) * uWarp;
  vec3 acc;
  for (int ch = 0; ch < 3; ch++){
    // each channel reads a slightly different strip at the outer edge: red nearest the centre, blue furthest,
    // so cards entering or leaving the flare split into cyan, blue and amber ghosts
    float off = uWarp * (ch == 0 ? -20.92 : (ch == 1 ? 0.0 : 11.91));
    float h = lensH(au) + off * smoothstep(289.8, 344.9, au);
    float h0 = lensH(au - 0.5) + off * smoothstep(289.8, 344.9, au - 0.5);
    float h1 = lensH(au + 0.5) + off * smoothstep(289.8, 344.9, au + 0.5);
    float fx = px * max(abs(h1 - h0), 0.02) * blur;
    float S = S0 * (ch == 0 ? 1.0 + e : (ch == 1 ? 1.0 : 1.0 - e));
    vec4 c = scene(vec2(sg * h, pu.y / S), fx, px / S * fyb, base);
    c.rgb = min(c.rgb * gain, vec3(c.a));
    acc[ch] = (c.rgb + (1.0 - c.a) * bg)[ch];
  }
  return acc;
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 pu = (fc - 0.5 * uRes) / uUnit;
  float halfH = 0.5 * uRes.y / uUnit;
  vec3 col = render(pu, halfH, 0);
  if (uMix > 0.0) col = mix(col, render(pu, halfH, 4), uMix);
  outColor = vec4(col, 1.0);
}`;

export interface GLUniforms {
  uTex: WebGLUniformLocation | null;
  uRes: WebGLUniformLocation | null;
  uUnit: WebGLUniformLocation | null;
  uPose: WebGLUniformLocation | null;
  uGlowCol: WebGLUniformLocation | null;
  uGlowShape: WebGLUniformLocation | null;
  uBg: WebGLUniformLocation | null;
  uWarp: WebGLUniformLocation | null;
  uMix: WebGLUniformLocation | null;
}

export interface GLState {
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  tex: WebGLTexture;
  loc: GLUniforms;
  aniso: EXT_texture_filter_anisotropic | null;
  layers: number;
  texW: number;
}

const UNIFORM_NAMES: (keyof GLUniforms)[] = [
  'uTex',
  'uRes',
  'uUnit',
  'uPose',
  'uGlowCol',
  'uGlowShape',
  'uBg',
  'uWarp',
  'uMix',
];

export function createGL(canvas: HTMLCanvasElement): GLState | null {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  const compile = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn(gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  const tex = gl.createTexture();
  if (!prog || !tex) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, 'aPos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn(gl.getProgramInfoLog(prog));
    return null;
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const loc = {} as GLUniforms;
  for (const n of UNIFORM_NAMES) loc[n] = gl.getUniformLocation(prog, n);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  return { gl, prog, tex, loc, aniso, layers: 0, texW: 0 };
}

export function uploadCards(st: GLState, canvases: HTMLCanvasElement[]): void {
  const { gl, tex } = st;
  const w = canvases[0].width;
  const h = canvases[0].height;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, w, h, canvases.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  canvases.forEach((cv, i) => {
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  });
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (st.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, st.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  st.layers = canvases.length;
  st.texW = w;
}

/* ------------------------------------------------------------------ */
/* Đường lui canvas 2D: xấp xỉ affine theo dải, không có lens blur.   */
/* ------------------------------------------------------------------ */

export interface PosedCard {
  pose: Pose;
  layer: number;
}

export function drawFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  unit: number,
  poses: PosedCard[],
  canvases: HTMLCanvasElement[],
  bg: string,
  glows: number[][],
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // dải sáng trên và dưới: một elip mềm cho mỗi thẻ đang quay mặt ra, như bản WebGL
  const gH = Math.min(h / 2 / unit, 288);
  for (const p of poses) {
    if (p.layer < 0) continue;
    const [mu, r, amp] = glowShape(p.pose);
    const a = Math.min(1, amp) * 0.9;
    if (a < 0.01) continue;
    const rx = r * 1.35 * unit;
    const col = glows[p.layer] || [127, 208, 240];
    const rgb = `${col[0]}, ${col[1]}, ${col[2]}`;
    for (const yy of [h / 2 - (gH - 11) * unit, h / 2 + (gH - 12) * unit]) {
      ctx.save();
      ctx.translate(w / 2 + mu * unit, yy);
      ctx.scale(1, (20 * unit) / rx);
      const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      rg.addColorStop(0, `rgba(${rgb}, ${a})`);
      rg.addColorStop(0.55, `rgba(${rgb}, ${a * 0.55})`);
      rg.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = rg;
      ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
      ctx.restore();
    }
  }
  const proj = (X: number, Zb: number, Y: number): [number, number] => {
    const D = FOCAL + Zb;
    return [w / 2 + ((X * FOCAL) / D) * unit, h / 2 - ((Y * FOCAL) / D) * unit];
  };
  const items = poses
    .filter((p) => p.layer >= 0)
    .map((p) => ({ ...p, depth: p.pose[1] }))
    .sort((a, b) => b.depth - a.depth);
  const strips = 32;
  // các dải kề nhau chồng nhẹ để mép cắt khử răng cưa không lộ đường nối
  const eps = 1.5 / Math.max(unit, 0.25);
  const half = CW / 2;
  // chiều cao viền thẻ tại s, theo góc bo
  const edgeY = (sv: number): number => {
    const dx = Math.abs(sv) - (half - CR);
    if (dx <= 0) return CH / 2;
    return CH / 2 - CR + Math.sqrt(Math.max(0, CR * CR - Math.min(dx, CR) ** 2));
  };
  for (const it of items) {
    const [cx, zb, psi] = it.pose;
    const cv = canvases[it.layer];
    if (!cv) continue;
    const tpu = cv.width / CW;
    const cs = Math.cos(psi);
    const sn = Math.sin(psi);
    const at = (sv: number, y: number): [number, number] => proj(cx + sv * cs, zb + sv * sn, y);
    for (let i = 0; i < strips; i++) {
      const s0 = -half + (CW * i) / strips - (i > 0 ? eps : 0);
      const s1 = -half + (CW * (i + 1)) / strips + (i < strips - 1 ? eps : 0);
      if (FOCAL + zb + s0 * sn < 10 || FOCAL + zb + s1 * sn < 10) continue;
      // clip: dải của viền thẻ (dải ở góc bám theo phần bo tròn)
      const n = Math.abs(s0) > half - CR - 1 || Math.abs(s1) > half - CR - 1 ? 6 : 1;
      ctx.save();
      ctx.beginPath();
      for (let k = 0; k <= n; k++) {
        const sv = Math.max(-half, Math.min(half, s0 + ((s1 - s0) * k) / n));
        const pt = at(sv, edgeY(sv));
        if (k === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      }
      for (let k = n; k >= 0; k--) {
        const sv = Math.max(-half, Math.min(half, s0 + ((s1 - s0) * k) / n));
        const pt = at(sv, -edgeY(sv));
        ctx.lineTo(pt[0], pt[1]);
      }
      ctx.closePath();
      ctx.clip();
      // affine lấy qua đường tâm của dải, quét dư một chút để phối cảnh không để lại khe hở
      const sm = (s0 + s1) / 2;
      const tl = at(s0, CH / 2);
      const tr = at(s1, CH / 2);
      const mt = at(sm, CH / 2);
      const mb = at(sm, -CH / 2);
      const sx0 = (s0 + half) * tpu;
      const sw = (s1 - s0) * tpu;
      const ov = 1.025;
      const a = (tr[0] - tl[0]) / sw;
      const b = (tr[1] - tl[1]) / sw;
      const c = ((mb[0] - mt[0]) / cv.height) * ov;
      const d = ((mb[1] - mt[1]) / cv.height) * ov;
      const smx = (sm + half) * tpu;
      // điểm texture (smx, H/2) rơi vào tâm đường tâm của dải
      const ox = (mt[0] + mb[0]) / 2 - a * smx - c * (cv.height / 2);
      const oy = (mt[1] + mb[1]) / 2 - b * smx - d * (cv.height / 2);
      ctx.setTransform(a, b, c, d, ox, oy);
      const x0 = Math.max(0, sx0 - 1);
      const x1 = Math.min(cv.width, sx0 + sw + 1);
      ctx.drawImage(cv, x0, 0, x1 - x0, cv.height, x0, 0, x1 - x0, cv.height);
      ctx.restore();
    }
  }
}
