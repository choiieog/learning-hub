import { DOCUMENT, NgTemplateOutlet, isPlatformBrowser } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  NgZone,
  PLATFORM_ID,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core'
import {
  type ArtPreset,
  type ArtRecipe,
  type FolderArt,
  fanSlot,
  hashString,
  paintArt,
  recipeOf,
  rng,
} from './glass-folder.engine'

export type { ArtPreset, ArtRecipe, FolderArt } from './glass-folder.engine'
export { ART_PRESETS } from './glass-folder.engine'

export type FolderFile = {
  name: string
  /** Dòng phụ: dung lượng, ngày, loại file. */
  meta?: string
  /** Biến file thành ảnh: art sinh tự động… */
  art?: ArtPreset | ArtRecipe
  /** …hoặc ảnh của bạn. Không có cả hai thì file là một tờ giấy. */
  image?: string
  /** Render thành link khi folder đang mở. */
  href?: string
}

// ---------------------------------------------------------------------------
// Canvas vẽ artwork: dùng như attribute trên thẻ <canvas>.

@Component({
  selector: 'canvas[gfArt]',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[style.width.px]': 'artW()',
    '[style.height.px]': 'artH()',
    '[style.max-width]': '"none"',
  },
})
export class GlassFolderArtCanvas {
  readonly art = input.required<ArtPreset | ArtRecipe>({ alias: 'gfArt' })
  readonly artSeed = input.required<number>()
  readonly artW = input.required<number>()
  readonly artH = input.required<number>()
  readonly artDensity = input.required<number>()
  readonly artPriority = input(0)

  // chuỗi key giúp effect không chạy lại khi recipe giống hệt nhau
  private readonly key = computed(() => JSON.stringify(recipeOf(this.art())))

  constructor() {
    const el = inject<ElementRef<HTMLCanvasElement>>(ElementRef).nativeElement
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return

    effect((onCleanup) => {
      const recipe = JSON.parse(this.key()) as ArtRecipe
      const seed = this.artSeed()
      const pw = Math.round(this.artW() * this.artDensity())
      const ph = Math.round(this.artH() * this.artDensity())
      const priority = this.artPriority()
      let live = true
      el.removeAttribute('data-ready')
      paintArt(recipe, seed, pw, ph, priority).then((src) => {
        if (!live) return
        el.width = src.width
        el.height = src.height
        el.getContext('2d')?.drawImage(src, 0, 0)
        el.setAttribute('data-ready', '')
      })
      onCleanup(() => {
        live = false
      })
    })
  }
}

// ---------------------------------------------------------------------------
// Hình học, theo đơn vị riêng của folder: vẽ ở 340 × 272 rồi scale theo `width`.

const W = 340
const H = 272
const HEADROOM = 54
const FRONT_TOP = 74
const FRONT_H = H - FRONT_TOP
const SHEET_W = 272
const SHEET_H = 184
const MAX_VISIBLE = 4

const BACK_PATH =
  'M0 56A22 22 0 0 1 22 34L146 34C170 34 172 0 198 0L318 0A22 22 0 0 1 340 22L340 250A22 22 0 0 1 318 272L22 272A22 22 0 0 1 0 250Z'
const FRONT_PATH =
  'M0 22A22 22 0 0 1 22 0L118 0C144 0 146 32 172 32L318 32A22 22 0 0 1 340 54L340 ' +
  (FRONT_H - 22) +
  'A22 22 0 0 1 318 ' +
  FRONT_H +
  'L22 ' +
  FRONT_H +
  'A22 22 0 0 1 0 ' +
  (FRONT_H - 22) +
  'Z'

const SAMPLE_FILES: FolderFile[] = [
  { name: 'Cover — final', meta: 'PNG · 4.8 MB', art: 'ember' },
  { name: 'Moodboard', meta: '24 images', art: 'dusk' },
  { name: 'Brief.pdf', meta: 'PDF · 1.2 MB' },
]

interface FolderItem {
  id: number
  file: FolderFile
  jx: string
  jr: string
  seed: number
}

let uidCounter = 0

@Component({
  selector: 'app-glass-folder',
  imports: [NgTemplateOutlet, GlassFolderArtCanvas],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: { class: 'gf-host' },
  styleUrl: './glass-folder.component.css',
  template: `
    <div
      #root
      class="gf-root"
      [attr.data-open]="open() ? '' : null"
      [attr.data-entered]="entered() ? '' : null"
      [style.width.px]="width()"
      [style.height.px]="rootHeight()"
    >
      <div class="gf-stage" [style.transform]="stageTransform()">
        <div class="gf-tilt">
          <div class="gf-shadow" aria-hidden="true"></div>

          <!-- back panel + artwork -->
          <div class="gf-back" [style.clip-path]="backClip" aria-hidden="true">
            @if (image(); as img) {
              <img class="gf-art" [src]="img" alt="" [attr.width]="backW" [attr.height]="backH" draggable="false" />
            } @else if (backArt(); as ba) {
              <canvas
                class="gf-art"
                [gfArt]="ba"
                [artSeed]="seed()"
                [artW]="backW"
                [artH]="backH"
                [artDensity]="density()"
                [artPriority]="0"
              ></canvas>
            }
            <div class="gf-back-sheen"></div>
          </div>
          <svg class="gf-rim gf-back-rim" viewBox="0 0 340 272" aria-hidden="true">
            <path [attr.d]="backPath"></path>
          </svg>

          <!-- front frosted glass, hinged on its bottom edge -->
          <div class="gf-front" [style.clip-path]="frontClip">
            <div class="gf-tint" aria-hidden="true"></div>
            <div class="gf-spec" aria-hidden="true"></div>
            <svg class="gf-rim gf-front-rim" viewBox="0 0 340 198" aria-hidden="true">
              <defs>
                <linearGradient [attr.id]="rimId" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stop-color="#fff" stop-opacity="0.95"></stop>
                  <stop offset="0.35" stop-color="#fff" stop-opacity="0.35"></stop>
                  <stop offset="1" stop-color="#fff" stop-opacity="0.12"></stop>
                </linearGradient>
              </defs>
              <path [attr.d]="frontPath" [attr.stroke]="rimUrl"></path>
            </svg>
            <button
              #hit
              type="button"
              class="gf-hit"
              [attr.aria-expanded]="open()"
              [attr.aria-label]="hitLabel()"
              (click)="toggleOpen()"
            ></button>
            <div class="gf-label">
              <span class="gf-title">{{ label() }}</span>
              @for (m of [metaLine()]; track m) {
                <span class="gf-meta">{{ m }}</span>
              }
            </div>
          </div>

          <!-- contents: after the glass in tab order, beneath it on screen -->
          <div
            class="gf-files"
            role="list"
            [attr.aria-label]="label() + ' contents'"
            [attr.inert]="open() ? null : ''"
          >
            @for (it of visible(); track it.id) {
              <div role="listitem" class="gf-sheet-slot">
                @if (it.file.href) {
                  <a
                    class="gf-sheet"
                    [class.gf-sheet--art]="it.picture"
                    [href]="it.file.href"
                    [style.--gf-slot]="it.slot"
                    [style.--gf-depth]="it.depth"
                    [style.--gf-jx]="it.jx"
                    [style.--gf-jr]="it.jr"
                    [style.z-index]="it.v + 1"
                    (click)="selectFile(it)"
                  >
                    <ng-container *ngTemplateOutlet="sheetInner; context: { $implicit: it }"></ng-container>
                  </a>
                } @else {
                  <button
                    type="button"
                    class="gf-sheet"
                    [class.gf-sheet--art]="it.picture"
                    [style.--gf-slot]="it.slot"
                    [style.--gf-depth]="it.depth"
                    [style.--gf-jx]="it.jx"
                    [style.--gf-jr]="it.jr"
                    [style.z-index]="it.v + 1"
                    (click)="selectFile(it)"
                  >
                    <ng-container *ngTemplateOutlet="sheetInner; context: { $implicit: it }"></ng-container>
                  </button>
                }
              </div>
            }
          </div>

          <ng-template #sheetInner let-it>
            @if (it.file.image) {
              <img class="gf-sheet-art" [src]="it.file.image" alt="" width="272" height="184" draggable="false" />
            } @else if (it.file.art) {
              <canvas
                class="gf-sheet-art"
                [gfArt]="it.file.art"
                [artSeed]="it.seed"
                [artW]="sheetW"
                [artH]="sheetH"
                [artDensity]="sheetDensity()"
                [artPriority]="1"
              ></canvas>
            } @else {
              <span class="gf-lines" aria-hidden="true">
                <i style="width: 86%"></i>
                <i style="width: 92%"></i>
                <i style="width: 64%"></i>
                <i style="width: 88%"></i>
                <i style="width: 42%"></i>
              </span>
            }
            <span class="gf-sheet-head">
              <span class="gf-sheet-name">{{ it.file.name }}</span>
              @if (it.file.meta) {
                <span class="gf-sheet-meta">{{ it.file.meta }}</span>
              }
            </span>
          </ng-template>

        </div>
      </div>
    </div>
  `,
})
export class GlassFolderComponent {
  // ---- inputs -------------------------------------------------------------
  readonly label = input('My Files')
  /** Dòng phụ. Mặc định là số file, tự cập nhật khi thêm. */
  readonly meta = input<string>()
  /** Preset, recipe riêng, hoặc `none` cho mặt sau mờ trơn. */
  readonly art = input<FolderArt>('aurora')
  readonly seed = input(3)
  /** Ảnh riêng cho mặt sau thay cho art sinh tự động. */
  readonly image = input<string>()
  /** Danh sách file. Chỉ đọc một lần lúc khởi tạo; sau đó folder tự giữ. */
  readonly files = input<FolderFile[]>(SAMPLE_FILES)
  /** Hỗ trợ two-way: `[(open)]="isOpen"`. */
  readonly open = model(false)
  readonly defaultOpen = input(false)
  readonly width = input(340)
  /** Tự lắp ráp khi cuộn tới lần đầu. */
  readonly appear = input(true)
  /** Trễ (ms) trước khi vào cảnh, để so le một hàng folder. */
  readonly appearDelay = input(0)

  // ---- outputs ------------------------------------------------------------
  readonly fileSelect = output<{ file: FolderFile; index: number }>()

  // ---- internals ----------------------------------------------------------
  private readonly zone = inject(NgZone)
  private readonly destroyRef = inject(DestroyRef)
  private readonly doc = inject(DOCUMENT)
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID))

  private readonly root = viewChild.required<ElementRef<HTMLElement>>('root')
  private readonly hitRef = viewChild<ElementRef<HTMLButtonElement>>('hit')

  private readonly uid = 'gf' + uidCounter++
  protected readonly rimId = 'gf-rim-' + this.uid
  protected readonly rimUrl = 'url(#gf-rim-' + this.uid + ')'

  private readonly items = signal<FolderItem[]>([])
  private nextId = 0
  protected readonly entered = signal(false)

  // geometry exposed to the template
  protected readonly backPath = BACK_PATH
  protected readonly frontPath = FRONT_PATH
  protected readonly backClip = "path('" + BACK_PATH + "')"
  protected readonly frontClip = "path('" + FRONT_PATH + "')"
  protected readonly backW = W + 24
  protected readonly backH = H + 24
  protected readonly sheetW = SHEET_W
  protected readonly sheetH = SHEET_H

  private readonly k = computed(() => this.width() / W)
  protected readonly rootHeight = computed(() => (H + HEADROOM) * this.k())
  protected readonly stageTransform = computed(
    () => 'translateY(' + HEADROOM * this.k() + 'px) scale(' + this.k() + ')',
  )
  private readonly dpr = this.browser ? window.devicePixelRatio || 1 : 1
  protected readonly density = computed(() => Math.min(1.5, Math.max(1, this.dpr)) * this.k())
  protected readonly sheetDensity = computed(() => Math.min(this.density(), 1.25))

  protected readonly backArt = computed(() => {
    const a = this.art()
    return a === 'none' ? null : a
  })

  private readonly count = computed(() => this.items().length)
  protected readonly metaLine = computed(
    () => this.meta() ?? this.count() + (this.count() === 1 ? ' item' : ' items'),
  )
  protected readonly hitLabel = computed(
    () => (this.open() ? 'Close ' : 'Open ') + this.label() + ', ' + this.count() + (this.count() === 1 ? ' item' : ' items'),
  )

  /** File mới nhất nằm trước cùng, sát kính. */
  protected readonly visible = computed(() => {
    const list = this.items()
    const start = Math.max(0, list.length - MAX_VISIBLE)
    const vis = list.slice(start)
    return vis.map((it, v) => ({
      ...it,
      v,
      index: start + v,
      slot: fanSlot(v, vis.length),
      depth: vis.length - 1 - v,
      picture: !!(it.file.art || it.file.image),
    }))
  })

  constructor() {
    // ---- vào cảnh + parallax theo con trỏ (chỉ ở trình duyệt) ---------------
    afterNextRender(() => {
      const el = this.root().nativeElement

      this.zone.runOutsideAngular(() => {
        let raf = 0
        let px = 0
        let py = 0
        const write = () => {
          raf = 0
          el.style.setProperty('--gf-px', px.toFixed(3))
          el.style.setProperty('--gf-py', py.toFixed(3))
        }
        const move = (e: PointerEvent) => {
          if (e.pointerType === 'touch') return
          const r = el.getBoundingClientRect()
          px = ((e.clientX - r.left) / r.width) * 2 - 1
          py = ((e.clientY - r.top) / r.height) * 2 - 1
          if (!raf) raf = requestAnimationFrame(write)
        }
        const leave = () => {
          px = 0
          py = 0
          if (!raf) raf = requestAnimationFrame(write)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerleave', leave)
        this.destroyRef.onDestroy(() => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerleave', leave)
          cancelAnimationFrame(raf)
        })
      })

      if (!this.appear()) return
      if (typeof IntersectionObserver === 'undefined') {
        this.entered.set(true)
        return
      }
      let t = 0
      const io = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return
          io.disconnect()
          t = window.setTimeout(() => this.zone.run(() => this.entered.set(true)), this.appearDelay())
        },
        { threshold: 0.25 },
      )
      io.observe(el)
      this.destroyRef.onDestroy(() => {
        io.disconnect()
        window.clearTimeout(t)
      })
    })

    // ---- Escape và bấm ra ngoài thì đóng ------------------------------------
    effect((onCleanup) => {
      if (!this.browser) return
      if (!this.open()) return

      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        this.open.set(false)
        this.hitRef()?.nativeElement.focus()
      }
      const onDown = (e: PointerEvent) => {
        if (!this.root().nativeElement.contains(e.target as Node)) this.open.set(false)
      }
      this.doc.addEventListener('keydown', onKey)
      this.doc.addEventListener('pointerdown', onDown)
      onCleanup(() => {
        this.doc.removeEventListener('keydown', onKey)
        this.doc.removeEventListener('pointerdown', onDown)
      })
    })
  }

  ngOnInit() {
    this.items.set(this.files().map((f) => this.makeItem(f)))
    if (this.defaultOpen() && !this.open()) this.open.set(true)
    if (!this.appear()) this.entered.set(true)
  }

  private makeItem(file: FolderFile): FolderItem {
    const id = this.nextId++
    const jitter = rng(hashString(file.name) + id)
    return {
      id,
      file,
      jx: ((jitter() - 0.5) * 10).toFixed(2) + 'px',
      jr: ((jitter() - 0.5) * 3.2).toFixed(2) + 'deg',
      seed: hashString(file.name) % 997,
    }
  }

  // ---- handlers -------------------------------------------------------------
  protected toggleOpen() {
    this.open.set(!this.open())
  }

  protected selectFile(it: { file: FolderFile; index: number }) {
    this.fileSelect.emit({ file: it.file, index: it.index })
  }
}
