// <wordmark-footer>: a reusable footer. Brand block, link columns, a legal row with optional
// social icons, a legal paragraph and a giant outlined wordmark whose letters rise one by one
// as the page runs out. Standalone component, Angular 17.3+, needs `gsap` (npm install gsap).
import { NgTemplateOutlet } from "@angular/common"
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  TemplateRef,
  ViewEncapsulation,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from "@angular/core"
import { Router } from "@angular/router"
import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

export interface FooterLink {
  label: string
  /** "#id" scrolls to that element ("#top" scrolls to the top); "/path" uses the Angular router; anything else is a normal link. */
  href?: string
  target?: string
}
export interface FooterColumn {
  title: string
  links: FooterLink[]
}
export interface FooterSocial {
  label: string
  /** Path data of a 24x24 stroke icon. */
  d: string
  href?: string
}
export interface FooterPalette {
  page?: string
  ink?: string
  muted?: string
  rule?: string
  /** Gradient tint inside the wordmark letters. */
  gold?: string
}

const DEFAULT_PALETTE: Required<FooterPalette> = {
  page: "#f5f4ee",
  ink: "#10292d",
  muted: "#66726f",
  rule: "#e2e0d6",
  gold: "#8c7b33",
}

@Component({
  selector: "wordmark-footer",
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  templateUrl: "./wordmark-footer.component.html",
  styleUrl: "./wordmark-footer.component.css",
  host: { style: "display:block" },
})
export class WordmarkFooterComponent {
  readonly brand = input("Brand")
  /** Replaces the default round-square initial beside the brand name (an `<ng-template>`). */
  readonly logo = input<TemplateRef<unknown> | null>(null)
  readonly brandHref = input("/")
  /** Short description under the brand. */
  readonly tagline = input<string | null>(null)
  readonly columns = input<FooterColumn[]>([])
  /** Small links in the bottom bar (Terms, Privacy…). */
  readonly legalLinks = input<FooterLink[]>([])
  /** Text in the bottom bar. Default: "© <year> <brand>". */
  readonly copyright = input<string | undefined>(undefined)
  readonly social = input<FooterSocial[]>([])
  /** A paragraph of small print under the bar. `null` hides it. */
  readonly legal = input<string | null>(null)
  /** The giant wordmark. Default: the brand. `null` hides it. */
  readonly wordmark = input<string | null | undefined>(undefined)
  /** CSS font-size of the wordmark. */
  readonly wordmarkSize = input("clamp(48px, 11vw, 190px)")
  /** Letters rise as you scroll. */
  readonly animate = input(true)
  /** No background of its own, so the host page's background shows through. */
  readonly transparent = input(false)
  readonly palette = input<FooterPalette | undefined>(undefined)
  readonly className = input<string | undefined>(undefined)
  /** Emits the href of a clicked link. */
  readonly linkClick = output<string>()

  private readonly destroyRef = inject(DestroyRef)
  private readonly router = inject(Router, { optional: true })
  private readonly rootRef = viewChild.required<ElementRef<HTMLElement>>("root")

  protected readonly year = new Date().getFullYear()
  protected readonly initial = computed(() => (this.brand().trim()[0] ?? "").toUpperCase())
  protected readonly copyrightText = computed(() => this.copyright() ?? "© " + this.year + " " + this.brand())
  protected readonly letters = computed(() => {
    const w = this.wordmark()
    if (w === null) return []
    return (w ?? this.brand()).split("").map((c) => (c === " " ? " " : c))
  })

  protected readonly styleMap = computed(() => {
    const p = { ...DEFAULT_PALETTE, ...(this.palette() ?? {}) }
    return {
      "--wf-page": p.page,
      "--wf-ink": p.ink,
      "--wf-muted": p.muted,
      "--wf-rule": p.rule,
      "--wf-gold": p.gold,
      "--wf-cols": String(Math.max(1, this.columns().length)),
      "--wf-mark-size": this.wordmarkSize(),
    } as Record<string, string>
  })

  constructor() {
    afterNextRender(() => this.initMotion())
  }

  protected go(href: string | undefined, e: Event) {
    if (!href) return
    this.linkClick.emit(href)
    const m = e as MouseEvent
    if (m.metaKey || m.ctrlKey || m.shiftKey || m.altKey || m.button) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const behavior = reduced ? "auto" : "smooth"
    if (href === "#" || href === "#top") {
      e.preventDefault()
      window.scrollTo({ top: 0, behavior })
    } else if (href.startsWith("#")) {
      const id = href.slice(1)
      const el = document.querySelector('[data-sec="' + CSS.escape(id) + '"], #' + CSS.escape(id))
      if (!el) return
      e.preventDefault()
      el.scrollIntoView({ behavior, block: "start" })
    } else if (href.startsWith("/") && this.router) {
      e.preventDefault()
      void this.router.navigateByUrl(href)
    }
  }

  protected block(e: Event) {
    e.preventDefault()
  }

  /** The wordmark rises letter by letter as the page runs out. */
  private initMotion() {
    const root = this.rootRef().nativeElement
    const mark = root.querySelector(".wf-mark")
    if (!mark || !this.animate()) return
    gsap.registerPlugin(ScrollTrigger)
    const mm = gsap.matchMedia()
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(mark.querySelectorAll("span"), {
        yPercent: 105,
        ease: "none",
        stagger: 0.04,
        scrollTrigger: { trigger: mark, start: "top bottom", end: "bottom bottom", scrub: 0.6 },
      })
    })
    let t = 0
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            clearTimeout(t)
            t = window.setTimeout(() => ScrollTrigger.refresh(), 160)
          })
        : null
    ro?.observe(document.body)
    this.destroyRef.onDestroy(() => {
      ro?.disconnect()
      clearTimeout(t)
      mm.revert()
    })
  }
}
