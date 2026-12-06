import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  signal,
} from '@angular/core';

export interface FaqItem {
  q: string;
  a: string;
}

export const DEFAULT_FAQS: FaqItem[] = [
  {
    q: 'Where does the yield come from?',
    a: 'Reserves are allocated across short-dated treasuries and over-collateralised lending markets. Net returns flow back to holders automatically — the number of tokens in your wallet grows, the price stays at one dollar.',
  },
  {
    q: 'Is it always worth one dollar?',
    a: 'Every token is backed one-to-one by dollar-denominated reserves held with regulated custodians, and can be redeemed for a dollar at any time. Reserves are attested monthly and visible on-chain.',
  },
  {
    q: 'Can I withdraw at any time?',
    a: 'Yes. There are no lockups, cliffs or exit fees. Swap on-chain instantly, or redeem to a bank account in one business day.',
  },
  {
    q: 'Which chains are supported?',
    a: 'Ethereum, Base, Arbitrum and Solana at launch, with native bridging between them. More networks follow as the beta grows.',
  },
  {
    q: 'What does it cost?',
    a: 'Holding is free. A small performance fee is taken from yield before it is distributed; the APY you see is already net of it.',
  },
];

let nextId = 0;

@Component({
  selector: 'app-faq-accordion',
  standalone: true,
  templateUrl: './faq-accordion.html',
  styleUrl: './faq-accordion.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-theme]': 'theme()' },
})
export class FaqAccordion {
  /** Nội dung phần đầu (bên trái) */
  readonly kicker = input('FAQ');
  readonly title = input('Questions, answered');
  readonly body = input(
    "Everything you need to know before planting your first dollar. Still curious? We're one message away.",
  );

  /** Danh sách câu hỏi */
  readonly faqs = input<FaqItem[]>(DEFAULT_FAQS);

  /** Mục mở sẵn khi tải trang (null = đóng hết) */
  readonly initialOpen = input<number | null>(0);

  /** 'auto' theo class .dark của phần tử cha, hoặc ép 'light' / 'dark' */
  readonly theme = input<'auto' | 'light' | 'dark'>('auto');

  /** Hiệu ứng hiện dần khi cuộn tới */
  readonly reveal = input(true);

  protected readonly uid = `faq${nextId++}`;
  protected readonly headId = `${this.uid}-h`;
  protected readonly open = signal<number | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      this.open.set(this.initialOpen());
      this.setupReveal();
    });
  }

  protected toggle(i: number): void {
    this.open.update((cur) => (cur === i ? null : i));
  }

  protected panelId(i: number): string {
    return `${this.uid}-qa${i}`;
  }

  // Chỉ ẩn những phần nằm dưới màn hình, và chỉ khi JS đã chạy.
  private setupReveal(): void {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!this.reveal() || reduced || typeof IntersectionObserver === 'undefined') return;

    const items = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-rv]'));
    const below = items.filter((n) => n.getBoundingClientRect().top > window.innerHeight * 0.92);
    below.forEach((n) => n.classList.add('lml-pre'));

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const n = e.target as HTMLElement;
          n.classList.add('lml-rv');
          n.classList.remove('lml-pre');
          io.unobserve(n);
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    below.forEach((n) => io.observe(n));
    this.destroyRef.onDestroy(() => io.disconnect());
  }
}
