import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

if (typeof window !== 'undefined') gsap.registerPlugin(ScrollTrigger);

export { gsap, ScrollTrigger };

export function clamp(v: number, a: number, b: number) {
  return Math.min(b, Math.max(a, v));
}

/** Bước đang hiển thị ứng với tiến độ cuộn p (0..1). */
export function stepAt(p: number, n: number) {
  return clamp(Math.floor(clamp(p, 0, 1) * n), 0, n - 1);
}

/** Tiến độ cuộn bên trong bước i (0..1), dùng cho thanh chạy trên mỗi bước. */
export function stepLocal(p: number, n: number, i: number) {
  return clamp(p * n - i, 0, 1);
}
