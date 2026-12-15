import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  OnDestroy,
  OnInit,
  afterNextRender,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { WarpCarouselComponent } from '../../../shared/ui/warp-carousel/warp-carousel.component';
import { PinnedStepperComponent } from '../../../shared/ui/pinned-stepper/pinned-stepper.component';
import { FolderFile, GlassFolderComponent } from '../../../shared/ui/glass-foler/glass-folder.component';
import { ShowcaseHeroComponent } from '../../../shared/ui/showcase-hero/showcase-hero.component';
import { FaqAccordion } from '../../../shared/ui/faq-accordion/faq-accordion';
import { CtaTubesComponent } from '../../../shared/ui/cta-tubes/cta-tubes.component';
import { FooterColumn, WordmarkFooterComponent } from '../../../shared/ui/wordmark-footer/wordmark-footer.component';

/**
 * Hiện dần phần tử khi cuộn tới (IntersectionObserver).
 *
 * Phần tử mang class `reveal` trong template (để không bị nháy nội dung) và directive chỉ
 * thêm `is-in` một lần khi nó vào khung nhìn. Người bật giảm chuyển động thấy nội dung ngay.
 */
@Directive({ selector: '[appReveal]' })
export class RevealOnScroll implements OnInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private observer: IntersectionObserver | null = null;

  ngOnInit(): void {
    const element = this.host.nativeElement;

    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      element.classList.add('is-in');
      return;
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            element.classList.add('is-in');
            this.observer?.disconnect();
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    );

    this.observer.observe(element);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}

interface SampleDocument {
  type: 'PDF' | 'DOCX' | 'PPTX';
  title: string;
  subject: string;
}

interface Feature {
  title: string;
  body: string;
  cta: string;
  link: string;
}

/**
 * Trang chủ công khai — điểm vào cho khách chưa đăng nhập.
 *
 * Bố cục lấy từ spec Teal Treasury (hero nhiều lớp, device mockup, dải 3 cột, feature
 * stage sticky đổi scene theo IntersectionObserver, coverage card, FAQ dạng rows, CTA
 * glow và footer wordmark) nhưng chuyển sang ngữ cảnh thư viện tài liệu: mockup là
 * giao diện thư viện, scene là tìm / đọc / chia sẻ, coverage card nói về quyền truy cập
 * tệp. Toàn bộ dữ liệu minh hoạ là tĩnh, không gọi API để trang mở được cả khi backend
 * chưa chạy.
 *
 * Bảng màu: trắng #FFFFFF, sương #C8DCDE, marine #8FC4C8, mực #0E2A32.
 * Chuyển động: hiện dần khi cuộn, header đổi nền, mockup trôi nhẹ và scene sticky đổi
 * theo panel đang đọc — tất cả tắt khi người dùng bật giảm chuyển động.
 */
@Component({
  selector: 'app-landing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RevealOnScroll, ShowcaseHeroComponent, WarpCarouselComponent, PinnedStepperComponent, GlassFolderComponent, FaqAccordion, CtaTubesComponent, WordmarkFooterComponent],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class Landing {
  protected readonly auth = inject(AuthService);
  protected readonly year = new Date().getFullYear();

  protected readonly scrolled = signal(false);
  /** Header trượt ra khỏi màn hình khi đã cuộn quá HEADER_HIDE_AT trang và đang cuộn xuống. */
  protected readonly headerHidden = signal(false);
  protected readonly parallax = signal(0);
  protected readonly activeScene = signal(0);
  /** Menu mục lục dạng rút gọn trên điện thoại. */
  protected readonly menuOpen = signal(false);

  private readonly scenePanels = viewChildren<ElementRef<HTMLElement>>('scenePanel');
  private readonly destroyRef = inject(DestroyRef);

  readonly heroTitle = 'Kho tài liệu sinh viên\n*trọn vẹn từng môn học*';

  /** Hai thẻ nổi trên khung màn hình của hero. */
  readonly heroFloats = [
    { title: 'Hiện có', value: '24 tài liệu', from: 'Môn học', to: 'Lập trình cơ bản' },
    { title: 'Vừa chia sẻ', value: 'Đề thi giữa kỳ', note: 'TL001', from: 'Bạn', to: 'Toán logic' },
  ];

  readonly heroPalette = {
    page: '#fbfbfc',
    ink: '#0e2a32',
    muted: '#4a666c',
    accent: '#0e2a32',
    gold: '#26636c',
    lilac: '#c8dcde',
    lilacInk: '#0e2a32',
    deep: '#0e2a32',
    chart: ['#0e2a32', '#26636c', '#8fc4c8'] as [string, string, string],
    glow: ['#c8dcde', '#8fc4c8', '#eaf4f4'] as [string, string, string],
  };

  /**
   * Về đầu trang. routerLink="/" khi đang ở "/" là điều hướng trùng URL nên router bỏ qua
   * và trang không cuộn; hàm này tự cuộn lên (mượt, trừ khi người dùng bật giảm chuyển động).
   */
  protected scrollToTop(event?: Event): void {
    event?.preventDefault();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }

  /** Link nội bộ về "/" trong footer (vd. "Trang chủ") cũng cuộn lên đầu trang. */
  protected onFooterClick(event: Event): void {
    const anchor = (event.target as HTMLElement | null)?.closest('a');
    if (anchor?.getAttribute('href') === '/') {
      this.scrollToTop(event);
    }
  }

  constructor() {
    afterNextRender(() => {
      if (typeof window === 'undefined') {
        return;
      }

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
      let frame = 0;
      let lastTop = window.scrollY;
      // Tỉ lệ quãng cuộn của cả trang (0.2 = 20%) từ đó header bắt đầu ẩn khi cuộn xuống.
      const HEADER_HIDE_AT = 0.15;

      const update = (): void => {
        frame = 0;
        const top = window.scrollY;

        this.scrolled.set(top > 12);

        // Ẩn khi cuộn xuống quá 20% trang, hiện lại ngay khi cuộn lên; ở đầu trang luôn hiện.
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const delta = top - lastTop;
        if (top <= 12) {
          this.headerHidden.set(false);
          lastTop = top;
        } else if (Math.abs(delta) > 3) {
          this.headerHidden.set(top > maxScroll * HEADER_HIDE_AT && delta > 0);
          lastTop = top;
        }
        this.parallax.set(reducedMotion.matches ? 0 : Math.min(24, top * 0.05));
      };

      const onScroll = (): void => {
        if (!frame) {
          frame = window.requestAnimationFrame(update);
        }
      };

      window.addEventListener('scroll', onScroll, { passive: true });
      update();

      let observer: IntersectionObserver | null = null;

      // Mobile xếp stage và panel theo chiều dọc (stage không sticky), nên giữ stage ở
      // scene đầu; chỉ desktop mới đổi scene theo panel đang đọc.
      if (
        typeof IntersectionObserver !== 'undefined' &&
        window.matchMedia('(min-width: 1024px)').matches
      ) {
        observer = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                const index = Number((entry.target as HTMLElement).dataset['sceneIndex']);
                if (Number.isFinite(index)) {
                  this.activeScene.set(index);
                }
              }
            }
          },
          { rootMargin: '-36% 0px -46% 0px', threshold: 0 },
        );

        for (const panel of this.scenePanels()) {
          observer.observe(panel.nativeElement);
        }
      }

      this.destroyRef.onDestroy(() => {
        window.removeEventListener('scroll', onScroll);
        observer?.disconnect();

        if (frame) {
          window.cancelAnimationFrame(frame);
        }
      });
    });
  }

  protected readonly features: Feature[] = [
    {
      title: 'Tìm đúng môn, đúng tài liệu.',
      body: 'Lọc theo môn, người đăng và loại tệp. Bộ lọc nằm trên URL, nên gửi link cho bạn cùng lớp là mở ra đúng kết quả đó.',
      cta: 'Xem thư viện tài liệu',
      link: '/documents',
    },
    {
      title: 'Đọc ngay, không rời trang.',
      body: 'PDF và DOCX mở trong trình đọc của Learning Hub. Tệp thuyết trình vẫn có nút tải về khi bạn cần mở bằng PowerPoint.',
      cta: 'Mở một tài liệu',
      link: '/documents',
    },
    {
      title: 'Chia sẻ một lần, dùng về sau.',
      body: 'Tải tệp lên, chọn môn và viết mô tả ngắn. Tài liệu nằm cùng chỗ với tài liệu của cả lớp và tìm lại được bằng từ khoá.',
      cta: 'Đăng tài liệu đầu tiên',
      link: '/auth/register',
    },
  ];

  protected readonly privacyPoints = [
    {
      icon: 'lock' as const,
      title: 'Chỉ mở khi đã đăng nhập',
      body: 'Mỗi lượt mở tệp đều kiểm tra phiên của bạn — không có chế độ khách',
    },
    {
      icon: 'link' as const,
      title: 'Không có link tải công khai',
      body: 'Đường dẫn tệp do hệ thống sinh và không thể đoán để chia sẻ ra ngoài',
    },
    {
      icon: 'eye-off' as const,
      title: 'Không lưu bản sao dùng chung',
      body: 'Tệp được trả về riêng cho từng phiên, không nằm trong cache công cộng',
    },
  ];

  // FAQ
  faqs = [
    { q: 'Tôi cần tài khoản thế nào?', a: 'Đăng ký bằng email, mở link xác thực trong hộp thư rồi đăng nhập' },
    { q: 'Có thể đọc trực tiếp trên web không?', a: 'Có. Cả ba định dạng PDF, DOCX và PPTX đều mở xem trực tiếp mà không cần tải về' },
    { q: 'Tài liệu được xếp theo gì?', a: 'Mỗi tài liệu thuộc đúng một môn học. Bạn có thể lọc thêm theo loại tệp và từ khoá trong tên tài liệu' },
    { q: 'Tôi có thể tải lên bao nhiêu tài liệu?', a: 'Bạn có thể tải lên bao nhiêu tài liệu tùy thích cho mỗi môn học' },

  ];

  // SUBJECT
  archiveFiles1: FolderFile[] = [
    { name: 'Đề thi cuối kỳ Lập trình cơ bản 2025.pdf', meta: 'PDF · 920 KB', art: 'aurora' },
    { name: 'Slide bài giảng Con trỏ & Mảng.pptx', meta: 'PPTX · 4.2 MB' },
    { name: 'Bài tập thực hành C/C++ (Tuần 1–8).docx', meta: 'DOCX · 1.5 MB', art: 'ember' },
  ]
  archiveFiles2: FolderFile[] = [
    { name: 'Bảng tra phân phối chuẩn & Student.pdf', meta: 'PDF · 450 KB' },
    { name: 'Slide Biến ngẫu nhiên & Phân phối xác suất.pptx', meta: 'PPTX · 5.6 MB', art: 'ember' },
    { name: 'Tổng hợp công thức Kiểm định giả thuyết.docx', meta: 'DOCX · 780 KB', art: 'dusk' },
  ]
  archiveFiles3: FolderFile[] = [
    { name: 'Slide Logic mệnh đề & Luật suy diễn.pptx', meta: 'PPTX · 3.1 MB', art: 'aurora' },
    { name: 'Bài tập quy nạp & Chứng minh phản chứng.pdf', meta: 'PDF · 1.1 MB', art: 'verdant' },
  ]

  // FOOTER
  readonly footerCopyright = `© 2026 Learning Hub`;
  readonly footerColumns: FooterColumn[] = [
    {
      title: 'Khám phá', links: [
        { label: 'Trang chủ', href: '/' },
        { label: 'Tính năng', href: '#tinh-nang' },
        { label: 'Môn học', href: '#mon-hoc' },
        { label: 'Bảo mật tệp', href: '#bao-mat' },
      ]
    },
    {
      title: 'Thư viện', links: [
        { label: 'Tài liệu', href: '/documents' },
        { label: 'Đăng tài liệu', href: '/auth/register' },
      ]
    },
    {
      title: 'Tài khoản', links: [
        { label: 'Đăng nhập', href: '/auth/login' },
        { label: 'Tạo tài khoản', href: '/auth/register' },
      ]
    },
    {
      title: 'Hỗ trợ', links: [
        { label: 'Câu hỏi thường gặp', href: '#cau-hoi' },
        { label: 'Liên hệ', href: 'https://discord.com/users/1001887195289878580', target: '_blank' },
        // TODO: thêm "Quy tắc chia sẻ", "Báo cáo vi phạm", "Hướng dẫn sử dụng" khi các trang này có thật
      ]
    },
  ];
  readonly footerSocial = [
    { label: 'X', href: 'https://x.com/choi_ieog', d: 'M4 4l16 16M20 4L4 20' },
    { label: 'GitHub', href: 'https://github.com/choiieog', d: 'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4M9 18c-4.51 2-5-2-7-2' },
    { label: 'Discord', href: 'https://discord.com/users/1001887195289878580', d: 'M8.5 17c-2.5-.2-4.2-1-4.2-1 .3-3.5 1.3-7 2.7-9.5 1.2-.6 2.5-.9 3.8-1l.5 1.1c1.5-.2 3-.2 4.5 0l.5-1.1c1.3.1 2.6.4 3.8 1 1.4 2.5 2.4 6 2.7 9.5 0 0-1.7.8-4.2 1l-1-1.5M9 12.2v.1M15 12.2v.1' },
  ];
  readonly footerPalette = { page: '#fbfbfc', ink: '#0e2a32', muted: '#4a666c', rule: 'rgb(14 42 50 / 0.1)', gold: '#26636c' };
}
