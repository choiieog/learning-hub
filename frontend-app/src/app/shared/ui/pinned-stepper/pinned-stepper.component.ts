import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  OnInit,
  ViewEncapsulation,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { DEFAULT_PINNED_STEPPER, type PinnedStepperData } from './pinned-stepper.data';
import { ScrollTrigger, gsap, stepAt, stepLocal } from './pinned-stepper.engine';
import {
  PinnedStepperIconComponent,
  PinnedStepperVistaComponent,
} from './pinned-stepper.parts';

type ShotState = 'load' | 'ok' | 'fail';

let stepperUid = 0;

@Component({
  selector: 'app-pinned-stepper',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  imports: [PinnedStepperIconComponent, PinnedStepperVistaComponent],
  styleUrl: './pinned-stepper.component.css',
  host: {
    '[style.background]': 'background()',
  },
  template: `
    <section #sec class="ps-stepper" [attr.aria-label]="ariaLabel()">
      <div #pin class="ps-stepper-pin">
        <div class="ps-stepper-copy">
          <div class="ps-stepper-name">
            <h3>{{ data().title }}</h3>
          </div>
          <p class="ps-stepper-text">{{ data().text }}</p>
          <ol class="ps-steps">
            @for (st of data().steps; track st.id; let k = $index) {
              <li [class.is-on]="k === active()">
                <span class="ps-step-bar" aria-hidden="true"><i></i></span>
                <button
                  type="button"
                  class="ps-step-btn"
                  [attr.aria-expanded]="k === active()"
                  [attr.aria-controls]="uid + '-shot'"
                  (click)="choose(k)"
                >
                  <span class="ps-step-num">{{ pad(k + 1, 2) }}</span>
                  {{ st.title }}
                </button>
                <div class="ps-step-body">
                  <div>
                    <p>{{ st.text }}</p>
                    @if (st.cta) {
                      <a class="ps-step-cta" [href]="st.cta.href" [attr.tabindex]="k === active() ? 0 : -1">
                        {{ st.cta.label }}
                        <ps-icon name="arrow" [size]="14" [stroke]="1.8" />
                      </a>
                    }
                  </div>
                </div>
              </li>
            }
          </ol>
        </div>

        <ps-vista extraClass="ps-stepper-vista" [level]="shown()" [count]="n">
          <!-- Mũi tên bắn từ góc trên trái vào đốm sáng ở góc trên phải -->
          <div class="ps-arrow" aria-hidden="true">
            @for (i of chevs; track i) {
              <span class="ps-chev" [style.--i]="i">
                <ps-icon name="chevron" [size]="18" [stroke]="2.4" />
                @if (i === chevs.length - 1) {
                  <i class="ps-trail"></i>
                }
              </span>
            }
          </div>

          <div
            class="ps-shot"
            [attr.id]="uid + '-shot'"
            role="region"
            [attr.aria-label]="data().title + ': ' + current().shot.page"
          >
            <div class="ps-shot-bar">
              <span class="ps-dots" aria-hidden="true"><i></i><i></i><i></i></span>
              @for (h of [current().shot.page]; track h) {
                <span class="ps-shot-page">{{ h }}</span>
              }
              <span class="ps-shot-step">{{ shown() + 1 }}/{{ n }}</span>
            </div>

            <div class="ps-shot-stage">
              @for (st of data().steps; track st.id; let k = $index) {
                <figure class="ps-shot-fig" [class.is-on]="k === shown()" [attr.aria-hidden]="k !== shown()">
                  <div class="ps-shot-empty">
                    <span class="ps-shot-ico" aria-hidden="true"><ps-icon name="image" [size]="20" /></span>
                    <b>Chụp ảnh màn hình cho bước {{ pad(k + 1, 2) }}</b>
                    <span>{{ st.shot.hint }}</span>
                    <code>{{ st.shot.src }}</code>
                  </div>
                  @if (shotState()[k] !== 'fail') {
                    <img
                      class="ps-shot-img"
                      [attr.src]="st.shot.src"
                      [attr.alt]="st.shot.alt"
                      [attr.data-ok]="shotState()[k] === 'ok' ? 'true' : 'false'"
                      decoding="async"
                      (load)="setShot(k, 'ok')"
                      (error)="setShot(k, 'fail')"
                    />
                  }
                </figure>
              }
            </div>
          </div>
        </ps-vista>
      </div>
    </section>
  `,
})
export class PinnedStepperComponent implements OnInit, AfterViewInit, OnDestroy {
  data = input<PinnedStepperData>(DEFAULT_PINNED_STEPPER);
  background = input<string | undefined>(undefined);
  ariaLabel = input('Cách Learning Hub hoạt động');

  private zone = inject(NgZone);
  private sec = viewChild.required<ElementRef<HTMLElement>>('sec');
  private pin = viewChild.required<ElementRef<HTMLElement>>('pin');

  uid = 'ps' + ++stepperUid;
  n = 0;
  readonly chevs = [0, 1, 2];

  reduced = signal(false);
  /** Bước đang được chọn (cột trái, thanh chạy). Đổi ngay khi cuộn tới. */
  active = signal(0);
  /** Bước đang hiện trong khung ảnh và quyết định độ rộng đốm sáng. Chỉ đổi khi mũi tên bắn trúng. */
  shown = signal(0);
  shotState = signal<ShotState[]>([]);

  current = computed(() => {
    const steps = this.data().steps;
    return steps[this.shown()] || steps[0];
  });

  private trig: ScrollTrigger | null = null;
  private mm: gsap.MatchMedia | null = null;
  private vistaCtx: gsap.Context | null = null;
  private mq: MediaQueryList | null = null;
  private onMqChange = () => this.reduced.set(!!this.mq && this.mq.matches);

  /** Bước người dùng muốn tới; mỗi lần bắn trúng thì `shown` nhảy thẳng tới giá trị mới nhất của nó. */
  private target = 0;
  private firing = false;
  private shotTl: gsap.core.Timeline | null = null;

  ngOnInit() {
    if (typeof window !== 'undefined' && window.matchMedia) {
      this.mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reduced.set(this.mq.matches);
      this.mq.addEventListener('change', this.onMqChange);
    }
    this.n = this.data().steps.length;
    this.shotState.set(this.data().steps.map(() => 'load' as ShotState));
  }

  ngAfterViewInit() {
    const s = this.sec().nativeElement;
    const p = this.pin().nativeElement;
    const n = this.n;
    this.zone.runOutsideAngular(() => {
      if (!this.reduced()) {
        this.vistaCtx = gsap.context(() => {
          const vista = s.querySelector<HTMLElement>('.ps-vista');
          if (vista) {
            gsap.fromTo(
              vista,
              { clipPath: 'inset(7% round 28px)' },
              {
                clipPath: 'inset(0% round 28px)',
                ease: 'none',
                scrollTrigger: { trigger: vista, start: 'top 92%', end: 'center center', scrub: true },
              },
            );
          }
        }, s);
      }

      this.mm = gsap.matchMedia();
      this.mm.add('(min-width: 1024px)', () => {
        const st = ScrollTrigger.create({
          trigger: s,
          start: 'top top',
          end: () => '+=' + Math.round(window.innerHeight * n * 0.75),
          pin: p,
          anticipatePin: 1,
          onUpdate: (self) => {
            const k = stepAt(self.progress, n);
            if (k !== this.target) {
              this.target = k;
              queueMicrotask(() => this.zone.run(() => this.active.set(k)));
              this.pump();
            }
            s.style.setProperty('--ps-sp', String(stepLocal(self.progress, n, k)));
          },
        });
        this.trig = st;
        return () => {
          this.trig = null;
          s.style.removeProperty('--ps-sp');
        };
      });
    });
  }

  ngOnDestroy() {
    if (this.mq) this.mq.removeEventListener('change', this.onMqChange);
    if (this.shotTl) this.shotTl.kill();
    if (this.vistaCtx) this.vistaCtx.revert();
    if (this.mm) this.mm.revert();
  }

  choose(k: number) {
    const t = this.trig;
    if (t) {
      const y = t.start + (t.end - t.start) * ((k + 0.12) / this.n);
      window.scrollTo({ top: y, behavior: this.reduced() ? 'auto' : 'smooth' });
      return;
    }
    this.target = k;
    this.active.set(k);
    this.pump();
  }

  /** Đưa `shown` về `target`: tiến lên thì bắn từng nấc, lùi lại hoặc giảm chuyển động thì đổi ngay. */
  private pump() {
    if (this.firing) {
      // Đang bay mà người dùng vẫn lướt tiếp: bay nhanh hơn cho kịp
      this.shotTl?.timeScale(this.speed());
      return;
    }
    const cur = this.shown();
    if (this.target === cur) return;
    if (this.reduced() || this.target < cur) {
      this.setShown(this.target);
      return;
    }
    this.shoot();
  }

  /** Càng trễ nhiều bước so với vị trí cuộn thì mũi tên bay càng nhanh. */
  private speed() {
    const behind = this.target - this.shown();
    return behind >= 3 ? 2.6 : behind === 2 ? 1.9 : 1.5;
  }

  private setShown(k: number) {
    this.zone.run(() => this.shown.set(k));
  }

  private shoot() {
    const root = this.sec().nativeElement;
    const arrow = root.querySelector<HTMLElement>('.ps-arrow');
    const glow = root.querySelector<HTMLElement>('.ps-glow');
    const core = root.querySelector<HTMLElement>('.ps-glow-core');
    const ring = root.querySelector<HTMLElement>('.ps-ring > i');
    const chevs = arrow ? Array.from(arrow.querySelectorAll<HTMLElement>('.ps-chev')) : [];
    const trail = arrow?.querySelector<HTMLElement>('.ps-trail') ?? null;
    if (!arrow || !glow || !core || !ring || !trail || chevs.length < 2) {
      this.setShown(this.target);
      return;
    }

    const last = chevs.length - 1;
    const GAP = 12; // khoảng cách giữa các mũi tên lúc nghỉ (px), khớp CSS
    const lead = chevs[last].getBoundingClientRect();
    const g = glow.getBoundingClientRect();
    const dx = g.left + g.width / 2 - (lead.left + lead.width / 2);

    this.firing = true;
    arrow.classList.add('is-firing');

    const T_LAUNCH = 0.15; // gom lại xong thì bắt đầu bay
    const T_FLY = 0.28; // thời gian bay của mũi tên dẫn đầu
    const T_HIT = T_LAUNCH + T_FLY; // lúc trúng đốm sáng
    const STAG = 0.04; // mũi tên sau xuất phát trễ hơn mũi trước

    this.zone.runOutsideAngular(() => {
      const tl = gsap.timeline({
        onComplete: () => {
          this.firing = false;
          this.shotTl = null;
          this.pump();
        },
      });
      this.shotTl = tl;
      tl.timeScale(this.speed());

      // 1) Gom: ba mũi tên dồn sát thành ">>" đậm, tỏa sáng
      tl.set(chevs, { opacity: 0.9 }, 0)
        .to(chevs, { x: (i: number) => (last - i) * (GAP / 2), scale: 1.12, opacity: 1, duration: T_LAUNCH, ease: 'power2.inOut' }, 0)
        .to(arrow, { filter: 'drop-shadow(0 0 7px rgb(150 215 222 / 0.9))', duration: T_LAUNCH }, 0);

      // 2) Bắn: tăng tốc về phía tâm đốm sáng; mũi sau xuất phát trễ nên khoảng cách giãn ra
      tl.to(
        chevs,
        { x: (i: number) => dx + (last - i) * GAP, duration: T_FLY, ease: 'power3.in', stagger: { each: STAG, from: 'end' } },
        T_LAUNCH,
      )
        .fromTo(trail, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.22, ease: 'power2.out' }, T_LAUNCH + 0.02)
        .to(trail, { opacity: 0, duration: 0.12, ease: 'none' }, T_HIT - 0.12);

      chevs.forEach((el, i) => {
        const arrive = T_HIT + (last - i) * STAG;
        tl.to(el, { scale: 0.4, opacity: 0, duration: 0.1, ease: 'power1.in' }, arrive - 0.1);
      });

      // 3) Trúng: đổi nội dung, đốm sáng nở thêm một nấc (độ rộng chạy bằng CSS transition), gợn sóng lan ra
      tl.add(() => this.setShown(this.target), T_HIT)
        .fromTo(core, { scale: 2.6, opacity: 1 }, { scale: 1, opacity: 0.5, duration: 0.9, ease: 'power3.out', clearProps: 'transform,opacity' }, T_HIT)
        .fromTo(ring, { scale: 0.08, opacity: 0.85 }, { scale: 1, opacity: 0, duration: 1.1, ease: 'power2.out', clearProps: 'transform,opacity' }, T_HIT);

      // 4) Trả mũi tên về vị trí cũ, hiện lại từ từ
      const T_BACK = T_HIT + last * STAG + 0.06;
      tl.set(arrow, { opacity: 0, filter: 'none' }, T_BACK)
        .add(() => {
          arrow.classList.remove('is-firing');
          gsap.set([...chevs, trail], { clearProps: 'transform,opacity' });
        }, T_BACK)
        .to(arrow, { opacity: 1, duration: 0.22, ease: 'power1.out', clearProps: 'opacity,filter' }, T_BACK + 0.02);
    });
  }

  setShot(k: number, state: ShotState) {
    this.shotState.update((xs) => xs.map((x, i) => (i === k ? state : x)));
  }

  pad(v: number, w: number) {
    return String(v).padStart(w, '0');
  }
}
