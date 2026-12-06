import { DOCUMENT, NgTemplateOutlet, isPlatformBrowser } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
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
import { GF_CSS } from './glass-folder.styles'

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

export type FolderMenuItem = {
  label: string
  onSelect?: () => void
  /** Màu đỏ, cho hành động nguy hiểm. */
  danger?: boolean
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
  styles: [GF_CSS],
  template: `
    <div
      #root
      class="gf-root"
      [attr.data-tone]="tone()"
      [attr.data-open]="open() ? '' : null"
      [attr.data-entered]="entered() ? '' : null"
      [attr.data-place]="labelPlacement()"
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
          @for (b of bumpKey(); track b) {
            <div class="gf-front" [class.gf-front--bump]="b > 0" [style.clip-path]="frontClip">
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
          }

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
                    [class.gf-sheet--drop]="it.id === dropped()"
                    [href]="it.file.href"
                    [style.--gf-slot]="it.slot"
                    [style.--gf-depth]="it.depth"
                    [style.--gf-jx]="it.jx"
                    [style.--gf-jr]="it.jr"
                    [style.z-index]="it.v + 1"
                    (click)="selectFile(it)"
                    (animationend)="onSheetAnimEnd(it.id)"
                  >
                    <ng-container *ngTemplateOutlet="sheetInner; context: { $implicit: it }"></ng-container>
                  </a>
                } @else {
                  <button
                    type="button"
                    class="gf-sheet"
                    [class.gf-sheet--art]="it.picture"
                    [class.gf-sheet--drop]="it.id === dropped()"
                    [style.--gf-slot]="it.slot"
                    [style.--gf-depth]="it.depth"
                    [style.--gf-jx]="it.jx"
                    [style.--gf-jr]="it.jr"
                    [style.z-index]="it.v + 1"
                    (click)="selectFile(it)"
                    (animationend)="onSheetAnimEnd(it.id)"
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

          @if (action() !== 'none') {
            <button
              #key
              type="button"
              class="gf-key"
              [class.gf-key--add]="action() === 'add'"
              [class.gf-key--more]="action() === 'more'"
              [attr.aria-label]="action() === 'add' ? 'Add a file to ' + label() : 'More options for ' + label()"
              [attr.aria-haspopup]="action() === 'more' ? 'menu' : null"
              [attr.aria-expanded]="action() === 'more' ? menuOpen() : null"
              [attr.aria-controls]="action() === 'more' ? menuId : null"
              (click)="onKeyClick()"
            >
              @if (action() === 'add') {
                @for (b of bumpKey(); track b) {
                  <svg class="gf-glyph gf-glyph--plus" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 4.5v15M4.5 12h15"></path>
                  </svg>
                }
              } @else {
                <svg class="gf-glyph gf-glyph--more" viewBox="0 0 30 12" aria-hidden="true">
                  <rect x="1" y="1.5" width="8" height="9" rx="3.4"></rect>
                  <rect x="11" y="1.5" width="8" height="9" rx="3.4"></rect>
                  <rect x="21" y="1.5" width="8" height="9" rx="3.4"></rect>
                </svg>
              }
            </button>
          }

          @if (action() === 'more') {
            <div
              #menuEl
              class="gf-menu"
              role="menu"
              [attr.id]="menuId"
              [attr.aria-label]="label() + ' options'"
              [attr.data-open]="menuOpen() ? '' : null"
              (keydown)="onMenuKey($event)"
            >
              @for (item of menuItems(); track $index) {
                <button
                  type="button"
                  role="menuitem"
                  class="gf-menu-item"
                  [class.gf-menu-item--danger]="item.danger"
                  [attr.tabindex]="menuOpen() ? -1 : null"
                  [disabled]="!menuOpen()"
                  (click)="selectMenu(item)"
                >
                  {{ item.label }}
                </button>
              }
            </div>
          }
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
  /** `light` kính sữa, `dark` kính khói. */
  readonly tone = input<'light' | 'dark'>('light')
  /** Preset, recipe riêng, hoặc `none` cho mặt sau mờ trơn. */
  readonly art = input<FolderArt>('aurora')
  readonly seed = input(3)
  /** Ảnh riêng cho mặt sau thay cho art sinh tự động. */
  readonly image = input<string>()
  /** Danh sách file. Chỉ đọc một lần lúc khởi tạo; sau đó folder tự giữ. */
  readonly files = input<FolderFile[]>(SAMPLE_FILES)
  readonly action = input<'add' | 'more' | 'none'>('add')
  /** Tạo file mới khi bấm `+`. Không trả gì thì thêm "Untitled". */
  readonly addFactory = input<(files: FolderFile[]) => FolderFile | void>()
  /** Mục cho menu `more`. Mục Open / Close luôn ở đầu. */
  readonly menu = input<FolderMenuItem[]>([])
  readonly labelPlacement = input<'bottom-left' | 'top-left' | 'top-right'>('bottom-left')
  /** Hỗ trợ two-way: `[(open)]="isOpen"`. */
  readonly open = model(false)
  readonly defaultOpen = input(false)
  readonly width = input(340)
  /** Tự lắp ráp khi cuộn tới lần đầu. */
  readonly appear = input(true)
  /** Trễ (ms) trước khi vào cảnh, để so le một hàng folder. */
  readonly appearDelay = input(0)

  // ---- outputs ------------------------------------------------------------
  readonly filesChange = output<FolderFile[]>()
  readonly fileSelect = output<{ file: FolderFile; index: number }>()

  // ---- internals ----------------------------------------------------------
  private readonly injector = inject(Injector)
  private readonly zone = inject(NgZone)
  private readonly destroyRef = inject(DestroyRef)
  private readonly doc = inject(DOCUMENT)
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID))

  private readonly root = viewChild.required<ElementRef<HTMLElement>>('root')
  private readonly hitRef = viewChild<ElementRef<HTMLButtonElement>>('hit')
  private readonly keyRef = viewChild<ElementRef<HTMLButtonElement>>('key')
  private readonly menuRef = viewChild<ElementRef<HTMLElement>>('menuEl')

  private readonly uid = 'gf' + uidCounter++
  protected readonly rimId = 'gf-rim-' + this.uid
  protected readonly rimUrl = 'url(#gf-rim-' + this.uid + ')'
  protected readonly menuId = 'gf-menu-' + this.uid

  private readonly items = signal<FolderItem[]>([])
  private nextId = 0
  protected readonly dropped = signal<number | null>(null)
  protected readonly bump = signal(0)
  protected readonly menuOpen = signal(false)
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

  protected readonly bumpKey = computed(() => [this.bump()])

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

  protected readonly menuItems = computed<FolderMenuItem[]>(() => [
    { label: this.open() ? 'Close folder' : 'Open folder', onSelect: () => this.open.set(!this.open()) },
    ...this.menu(),
  ])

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
      const open = this.open()
      const menuOpen = this.menuOpen()
      if (!open && !menuOpen) return

      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        if (this.menuOpen()) {
          this.menuOpen.set(false)
          this.keyRef()?.nativeElement.focus()
        } else {
          this.open.set(false)
          this.hitRef()?.nativeElement.focus()
        }
      }
      const onDown = (e: PointerEvent) => {
        const t = e.target as Node
        const menuEl = this.menuRef()?.nativeElement
        const keyEl = this.keyRef()?.nativeElement
        if (this.menuOpen() && !menuEl?.contains(t) && !keyEl?.contains(t)) this.menuOpen.set(false)
        if (this.open() && !this.menuOpen() && !this.root().nativeElement.contains(t)) this.open.set(false)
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
    this.menuOpen.set(false)
    this.open.set(!this.open())
  }

  protected onKeyClick() {
    if (this.action() === 'add') {
      this.addFile()
      return
    }
    const next = !this.menuOpen()
    this.menuOpen.set(next)
    if (next) {
      // các mục menu đang `disabled`; chờ render xong mới focus được
      afterNextRender(
        () => this.menuRef()?.nativeElement.querySelector<HTMLElement>('[role=menuitem]')?.focus(),
        { injector: this.injector },
      )
    }
  }

  private addFile() {
    const current = this.items().map((i) => i.file)
    const made = this.addFactory()?.(current)
    const file: FolderFile = made || { name: 'Untitled ' + (current.length + 1), meta: 'Just now' }
    const item = this.makeItem(file)
    this.items.update((list) => [...list, item])
    this.dropped.set(item.id)
    this.bump.update((b) => b + 1)
    this.filesChange.emit([...current, file])
  }

  protected onSheetAnimEnd(id: number) {
    if (this.dropped() === id) this.dropped.set(null)
  }

  protected selectFile(it: { file: FolderFile; index: number }) {
    this.fileSelect.emit({ file: it.file, index: it.index })
  }

  protected selectMenu(item: FolderMenuItem) {
    this.menuOpen.set(false)
    this.keyRef()?.nativeElement.focus()
    item.onSelect?.()
  }

  protected onMenuKey(e: KeyboardEvent) {
    const root = this.menuRef()?.nativeElement
    const items = Array.from(root?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])
    const at = items.indexOf(this.doc.activeElement as HTMLElement)
    const go = (i: number) => {
      e.preventDefault()
      items[(i + items.length) % items.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(items.length - 1)
    else if (e.key === 'Tab') this.menuOpen.set(false)
  }
}
