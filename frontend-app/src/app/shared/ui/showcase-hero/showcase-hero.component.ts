// <showcase-hero>: a reusable hero block. Headline that rises out of line masks, a sub-text,
// two buttons and a static device frame (a screen you fill with your own image) that lies
// back and stands up as it scrolls into view. Nothing inside the frame is interactive.
//
// Needs `gsap` (npm install gsap). Standalone component, Angular 17.3+.
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  ViewEncapsulation,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from "@angular/core"
import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

export interface ShowcaseLink {
  label: string
  /** "#section" scrolls to the element with that `id` / `data-sec`; anything else is a normal link. */
  href?: string
}

/** A small dark card floating over the frame: a title, an optional value and note, and a "from -> to" row. */
export interface ShowcaseFloat {
  title: string
  value?: string
  note?: string
  from: string
  to: string
}

export interface ShowcasePalette {
  page?: string
  ink?: string
  muted?: string
  rule?: string
  /** Primary button and the dark parts. */
  accent?: string
  accentInk?: string
  /** The *accent* words in the headline. */
  gold?: string
  /** The soft secondary button. */
  lilac?: string
  lilacInk?: string
  /** Colour of the soft glow behind the frame (the first one if you pass a list). */
  glow?: string | string[]
  /** The dark floating cards. */
  deep?: string
  deepInk?: string
  deepMuted?: string
}

const DEFAULT_PALETTE: Required<Omit<ShowcasePalette, "glow">> & { glow: string } = {
  page: "#f5f4ee",
  ink: "#10292d",
  muted: "#66726f",
  rule: "#e2e0d6",
  accent: "#0f3238",
  accentInk: "#ffffff",
  gold: "#8c7b33",
  lilac: "#cdc8f6",
  lilacInk: "#1e1a44",
  glow: "#cdc8f6",
  deep: "#0c2f35",
  deepInk: "#eef2ec",
  deepMuted: "#93aaa6",
}

/**
 * The text split into words, each flagged when it sat inside *asterisks*. `glue` means no space follows
 * ("*Treasury*—centralized"); a dash that opens a glued word moves to the word before as its unmarked
 * `tail`, so a narrow line breaks after the dash rather than before it.
 */
function markedWords(text: string) {
  const out: { word: string; mark: boolean; br: boolean; glue: boolean; tail: string }[] = []
  let trail = false
  text.split("*").forEach((part, i) => {
    const lead = /^\S/.test(part)
    part.split("\n").forEach((line, j) => {
      if (j > 0 && out.length) out[out.length - 1].br = true
      line.split(/[ \t]+/).forEach((w, k) => {
        if (!w) return
        if (i > 0 && j === 0 && k === 0 && lead && trail && out.length) out[out.length - 1].glue = true
        out.push({ word: w, mark: i % 2 === 1, br: false, glue: false, tail: "" })
      })
    })
    if (part) trail = /\S$/.test(part)
  })
  for (let k = 0; k < out.length - 1; k++) {
    const m = out[k].glue && !out[k].tail ? out[k + 1].word.match(/^[\u2014\u2013]+/) : null
    if (!m) continue
    out[k].tail = m[0]
    out[k + 1].word = out[k + 1].word.slice(m[0].length)
    if (!out[k + 1].word) {
      out[k].glue = out[k + 1].glue
      out[k].br = out[k + 1].br
      out.splice(k + 1, 1)
    }
  }
  return out
}

@Component({
  selector: "showcase-hero",
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./showcase-hero.component.html",
  styleUrl: "./showcase-hero.component.css",
  host: { style: "display:block" },
})
export class ShowcaseHeroComponent {
  /** Headline. *asterisks* set words in the accent colour, "\n" breaks the line. `null` hides the whole text block. */
  readonly title = input<string | null>("*Your product,*\nshown at its best")
  /** Sub-text under the headline. `null` or "" hides it. */
  readonly text = input<string | null>("A short sentence that says what it does and who it is for.")
  readonly primary = input<ShowcaseLink | null>({ label: "Get started", href: "#get-started" })
  readonly secondary = input<ShowcaseLink | null>({ label: "Learn more", href: "#learn-more" })
  /** Screen content of the device frame: any image URL. Without it an empty placeholder screen is shown. */
  readonly image = input<string | undefined>(undefined)
  readonly imageAlt = input("")
  /** Aspect ratio of the screen (used by the placeholder and to reserve space before the image loads). */
  readonly imageRatio = input("16 / 10")
  /** Two floating cards: the first top-right, the second bottom-left. `null` hides them. */
  readonly floats = input<ShowcaseFloat[] | null>([
    { title: "Saved", value: "24 items", from: "Folder A", to: "Your library" },
    { title: "Shared", value: "New file", note: "just now", from: "You", to: "Your team" },
  ])
  /** The frame lies back and stands up as you scroll. */
  readonly tilt = input(true)
  /** No background and no own glow, so the host page's background shows through. */
  readonly transparent = input(false)
  readonly palette = input<ShowcasePalette | undefined>(undefined)
  readonly className = input<string | undefined>(undefined)
  /** Emits the href of a button when it is clicked. */
  readonly linkClick = output<string>()

  private readonly destroyRef = inject(DestroyRef)
  private readonly rootRef = viewChild.required<ElementRef<HTMLElement>>("root")

  protected readonly words = computed(() => {
    const t = this.title()
    return t === null ? [] : markedWords(t)
  })

  protected readonly styleMap = computed(() => {
    const p = { ...DEFAULT_PALETTE, ...(this.palette() ?? {}) }
    const glow = Array.isArray(p.glow) ? p.glow[0] : p.glow
    return {
      "--sh-page": p.page,
      "--sh-ink": p.ink,
      "--sh-muted": p.muted,
      "--sh-rule": p.rule,
      "--sh-accent": p.accent,
      "--sh-accent-ink": p.accentInk,
      "--sh-gold": p.gold,
      "--sh-lilac": p.lilac,
      "--sh-lilac-ink": p.lilacInk,
      "--sh-glow": glow ?? DEFAULT_PALETTE.glow,
      "--sh-deep": p.deep,
      "--sh-deep-ink": p.deepInk,
      "--sh-deep-muted": p.deepMuted,
      "--sh-ratio": this.imageRatio(),
    } as Record<string, string>
  })

  constructor() {
    afterNextRender(() => this.initMotion())
  }

  /** "#id" buttons scroll to the matching element of the host page; other hrefs are left to the browser/router. */
  protected go(href: string | undefined, e: Event) {
    if (!href) return
    this.linkClick.emit(href)
    if (!href.startsWith("#") || href.length < 2) return
    const id = href.slice(1)
    const el = document.querySelector('[data-sec="' + CSS.escape(id) + '"], #' + CSS.escape(id))
    if (!el) return
    e.preventDefault()
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" })
  }

  private initMotion() {
    const root = this.rootRef().nativeElement
    gsap.registerPlugin(ScrollTrigger)
    const q = gsap.utils.selector(root)
    const one = (s: string) => q(s)[0] as Element | undefined
    const mm = gsap.matchMedia()
    mm.add({ motion: "(prefers-reduced-motion: no-preference)", wide: "(min-width: 900px)" }, (ctx) => {
      const { motion, wide } = ctx.conditions as { motion: boolean; wide: boolean }
      if (!motion) return

      // the headline rises out of its line masks, the frame follows
      const tl = gsap.timeline({ defaults: { ease: "power4.out" } })
      if (q(".sh-word").length) tl.from(q(".sh-word"), { yPercent: 118, rotate: 3, duration: 1.15, stagger: 0.055 })
      if (q(".sh-fade").length) tl.from(q(".sh-fade"), { y: 18, autoAlpha: 0, duration: 0.9, stagger: 0.08 }, "-=0.8")
      tl.from(q(".sh-device-wrap"), { y: 140, autoAlpha: 0, duration: 1.3 }, "-=0.75")
      if (q(".sh-float").length) tl.from(q(".sh-float"), { x: 70, autoAlpha: 0, duration: 1.1, stagger: 0.14 }, "-=0.9")

      // the frame lies back and stands up as it comes into view
      const device = one(".sh-device")
      const wrap = one(".sh-device-wrap")
      if (device && wrap && this.tilt())
        gsap.fromTo(
          device,
          { rotateX: wide ? 24 : 12, scale: wide ? 0.9 : 0.96, y: wide ? -10 : 0 },
          { rotateX: 0, scale: 1, y: 0, ease: "none", scrollTrigger: { trigger: wrap, start: "top 96%", end: wide ? "top 18%" : "top 40%", scrub: 0.7 } },
        )

      // the floating cards drift at their own speeds
      const hero0 = one(".sh-hero")
      if (wide && hero0)
        q(".sh-float-in").forEach((el, i) =>
          gsap.to(el, { y: -70 - i * 60, rotate: i ? 2 : -2, ease: "none", scrollTrigger: { trigger: hero0, start: "top top", end: "bottom top", scrub: true } }),
        )

      const glow = one(".sh-glow")
      const hero = one(".sh-hero")
      if (glow && hero) gsap.to(glow, { yPercent: 30, scale: 1.25, ease: "none", scrollTrigger: { trigger: hero, start: "top top", end: "bottom top", scrub: true } })
    })

    // late layout shifts (fonts, image load) move the triggers
    let t = 0
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            clearTimeout(t)
            t = window.setTimeout(() => ScrollTrigger.refresh(), 160)
          })
        : null
    ro?.observe(root)
    this.destroyRef.onDestroy(() => {
      ro?.disconnect()
      clearTimeout(t)
      mm.revert()
    })
  }
}
