import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, computed, effect, inject, input, output, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TubesBackgroundComponent } from './tubes-background.component';
import { TalkRequest, isEmail, splitLines } from './cta-tubes.types';

/**
 * Khối "Call to action" độc lập: nền tubes (WebGL), form email, hộp thoại "Talk to us".
 * Không phụ thuộc GSAP hay các file khác của landing Cairn.
 */
@Component({
  selector: 'app-cta-tubes',
  standalone: true,
  imports: [TubesBackgroundComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cta-tubes.component.html',
  styleUrl: './cta-tubes.component.css',
})
export class CtaTubesComponent {
  readonly kicker = input('Talk to us');
  /** Dùng "\n" để xuống dòng. */
  readonly heading = input('Every call answered.\nStarting tonight.');
  readonly text = input('Most teams are live in fourteen days, on their own numbers, with their own voice.');
  readonly action = input('Talk to us');
  readonly assurances = input<string[]>(['SOC 2 Type II', 'HIPAA ready', 'Live in 14 days']);
  /** Tên hiển thị trong hộp thoại cảm ơn. */
  readonly brand = input('Cairn');
  readonly volumes = input<string[]>(['Under 10k', '10k–100k', '100k–1M', '1M+']);
  readonly height = input('clamp(540px, 86svh, 780px)');
  readonly tubeColors = input<string[]>(['#f967fb', '#53bc28', '#6958d5']);
  readonly lightColors = input<string[]>(['#83f36e', '#fe8a2e', '#ff008a', '#60aed5']);
  readonly lightIntensity = input(200);
  /** Khung mở rộng dần từ khung nhỏ ra toàn bề rộng khi cuộn tới (tắt bằng [expand]="false"). */
  readonly expand = input(true);
  /** Tiêu đề dùng font serif của landing Cairn; mặc định dùng font của trang. */
  readonly serif = input(false);
  /**
   * Nếu truyền `primary`, khối hiển thị nút liên kết (routerLink) thay cho form email + hộp thoại.
   * Ví dụ: [primary]="{ label: 'Tạo tài khoản', link: '/auth/register' }".
   */
  readonly primary = input<{ label: string; link: string } | null>(null);
  readonly secondary = input<{ label: string; link: string } | null>(null);

  /** Tuỳ chọn: hàm gọi API. Nếu ném lỗi, form hiện thông báo thất bại. */
  readonly onSubscribe = input<((email: string) => unknown) | undefined>(undefined);
  readonly onTalk = input<((data: TalkRequest) => unknown) | undefined>(undefined);
  /** Sự kiện phát ra sau khi gửi thành công. */
  readonly subscribed = output<string>();
  readonly talked = output<TalkRequest>();

  protected readonly lines = computed(() => splitLines(this.heading()));

  // ---- form email ----
  protected readonly email = signal('');
  protected readonly state = signal<'idle' | 'error' | 'busy' | 'sent' | 'failed'>('idle');

  // ---- hộp thoại ----
  protected readonly dialogOpen = signal(false);
  protected readonly f = signal<TalkRequest>({ name: '', email: '', company: '', volume: '', message: '' });
  protected readonly tried = signal(false);
  protected readonly dState = signal<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  protected readonly bad = computed(() => ({
    name: !this.f().name.trim(),
    email: !isEmail(this.f().email),
    company: !this.f().company.trim(),
  }));
  protected readonly firstName = computed(() => this.f().name.trim().split(' ')[0]);

  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private opener: HTMLElement | null = null;

  constructor() {
    afterNextRender(() => this.initExpand());

    // Khi hộp thoại hiện ra, đưa focus vào ô đầu tiên.
    effect(() => {
      const b = this.box();
      if (b) (b.nativeElement.querySelector('input') as HTMLInputElement | null)?.focus();
    });
  }

  /**
   * Hiệu ứng "phóng to" khi cuộn: khung bắt đầu thu nhỏ (clip-path inset 12% 9%, bo góc 40px)
   * rồi mở dần ra toàn khung (bo 14px) khi cuộn từ 96% xuống 25% chiều cao màn hình.
   * Có làm mượt (lerp) để giống scrub của GSAP; không dùng thư viện nào.
   */
  private initExpand(): void {
    const el = this.stage()?.nativeElement;
    if (!el || typeof window === 'undefined') return;

    const apply = (p: number) => {
      const k = 1 - p;
      el.style.clipPath = `inset(${12 * k}% ${9 * k}% ${12 * k}% ${9 * k}% round ${14 + 26 * k}px)`;
    };

    if (!this.expand() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply(1);
      return;
    }

    let target = 0;
    let current = -1;
    let raf = 0;

    const step = () => {
      raf = 0;
      current += (target - current) * 0.14;
      if (Math.abs(target - current) < 0.001) current = target;
      apply(current);
      if (current !== target) raf = requestAnimationFrame(step);
    };

    const measure = () => {
      const vh = window.innerHeight;
      const top = el.getBoundingClientRect().top;
      const start = vh * 0.96;
      const end = vh * 0.25;
      target = Math.min(1, Math.max(0, (start - top) / (start - end)));
      if (current < 0) {
        current = target; // lần đầu: vào thẳng trạng thái đúng, không chạy hiệu ứng
        apply(current);
      } else if (!raf) {
        raf = requestAnimationFrame(step);
      }
    };

    this.zone.runOutsideAngular(() => {
      window.addEventListener('scroll', measure, { passive: true });
      window.addEventListener('resize', measure);
    });
    measure();

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      if (raf) cancelAnimationFrame(raf);
    });
  }

  protected onEmail(e: Event) {
    this.email.set((e.target as HTMLInputElement).value);
    if (this.state() === 'error' || this.state() === 'failed') this.state.set('idle');
  }

  protected async submit(e: Event) {
    e.preventDefault();
    if (!isEmail(this.email())) {
      this.state.set('error');
      return;
    }
    this.state.set('busy');
    try {
      const addr = this.email().trim();
      const fn = this.onSubscribe();
      if (fn) await fn(addr);
      this.state.set('sent');
      this.subscribed.emit(addr);
    } catch {
      this.state.set('failed');
    }
  }

  protected openDialog() {
    this.opener = document.activeElement as HTMLElement | null;
    this.f.update((x) => ({ ...x, volume: x.volume || this.volumes()[1] || this.volumes()[0] || '' }));
    this.dialogOpen.set(true);
  }

  protected closeDialog() {
    this.dialogOpen.set(false);
    if (this.opener && this.opener.focus) this.opener.focus();
  }

  protected onBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.closeDialog();
  }

  /** Esc để đóng; Tab xoay vòng trong hộp thoại. */
  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      this.closeDialog();
    }
    const b = this.box();
    if (e.key === 'Tab' && b) {
      const els = Array.from(b.nativeElement.querySelectorAll('button,input,textarea,a[href]')).filter(
        (x) => !(x as HTMLButtonElement).disabled,
      ) as HTMLElement[];
      if (!els.length) return;
      const a = els[0];
      const z = els[els.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    }
  }

  protected setField(k: 'name' | 'email' | 'company' | 'message', e: Event) {
    const v = (e.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.f.update((x) => ({ ...x, [k]: v }));
  }

  protected setVolume(v: string) {
    this.f.update((x) => ({ ...x, volume: v }));
  }

  protected async submitTalk(e: Event) {
    e.preventDefault();
    this.tried.set(true);
    const b = this.bad();
    if (b.name || b.email || b.company) return;
    this.dState.set('busy');
    try {
      const data = { ...this.f(), email: this.f().email.trim() };
      const fn = this.onTalk();
      if (fn) await fn(data);
      this.dState.set('sent');
      this.talked.emit(data);
    } catch {
      this.dState.set('failed');
    }
  }
}
