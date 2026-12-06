import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  PLATFORM_ID,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

const TUBES_CDN_URL = 'https://cdn.jsdelivr.net/npm/threejs-components@0.0.19/build/cursors/tubes1.min.js';

/** Sinh mảng màu hex ngẫu nhiên */
export function randomColors(count: number): string[] {
  return Array.from({ length: count }, () => '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0'));
}

@Component({
  selector: 'app-tubes-background',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tubes-container" [class]="className()" (click)="onClick($event)">
      <canvas #canvas class="tubes-canvas"></canvas>
      <!-- Content overlay -->
      <div class="tubes-content">
        <ng-content />
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
        height: 100%;
      }
      .tubes-container {
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 400px;
        overflow: hidden;
        background: #000;
      }
      .tubes-canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
        touch-action: none;
      }
      .tubes-content {
        position: relative;
        z-index: 10;
        width: 100%;
        height: 100%;
        /* để con trỏ đi xuyên xuống canvas; phần tử tương tác tự bật lại pointer-events: auto */
        pointer-events: none;
      }
    `,
  ],
})
export class TubesBackgroundComponent implements AfterViewInit, OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  /** Class CSS bổ sung cho container */
  readonly className = input('');
  /** Bật/tắt đổi màu ngẫu nhiên khi click */
  readonly enableClickInteraction = input(true);
  readonly colors = input<string[]>(['#f967fb', '#53bc28', '#6958d5']);
  readonly lightColors = input<string[]>(['#83f36e', '#fe8a2e', '#ff008a', '#60aed5']);
  readonly lightIntensity = input(200);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private tubesApp: any = null;
  private destroyed = false;

  async ngAfterViewInit(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return; // bỏ qua khi SSR

    // Chạy ngoài Angular zone để vòng lặp animation không kích hoạt change detection
    await this.zone.runOutsideAngular(async () => {
      try {
        // Dùng biến + magic comment để bundler không cố resolve URL
        const url = TUBES_CDN_URL;
        const module = await import(/* webpackIgnore: true */ /* @vite-ignore */ url);
        if (this.destroyed) return;
        this.tubesApp = module.default(this.canvasRef().nativeElement, {
          tubes: {
            colors: this.colors(),
            lights: { intensity: this.lightIntensity(), colors: this.lightColors() },
          },
        });
      } catch (error) {
        console.error('Failed to load TubesCursor:', error);
      }
    });
  }

  onClick(e: MouseEvent): void {
    if (!this.enableClickInteraction() || !this.tubesApp) return;
    // Bấm vào ô nhập / nút bên trong nội dung thì không đổi màu
    const t = e.target as HTMLElement | null;
    if (t && t.closest('input,button,a,label,textarea,form')) return;
    this.tubesApp.tubes.setColors(randomColors(3));
    this.tubesApp.tubes.setLightsColors(randomColors(4));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    try {
      this.tubesApp?.dispose?.();
      this.tubesApp?.destroy?.();
    } catch {
      /* ignore */
    }
    this.tubesApp = null;
  }
}
