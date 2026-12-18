import * as look from '../game/look'
import { drawMark, markBounds, markSvg, paintWall, squareView, type View } from './render'

/**
 * Dev-only brand export page (brand.html, served by `npm run dev` only; never built).
 * Renders every asset, previews it, and "Save all" writes them through the dev server.
 */

interface Asset {
  name: string
  /** Where the dev server writes it, relative to frontend/. */
  label: string
  make: () => Promise<Blob | string>
}

const TAGLINE = 'Daily 3D Silhouette Speedrun — polyspeedrun.com'
const GEO = `'Futura', 'Century Gothic', 'Avenir Next', 'Trebuchet MS', system-ui, sans-serif`
// No ui-monospace here: canvas rejects a font list it cannot parse, keeping the previous font.
const MONO = `'Cascadia Mono', 'SF Mono', 'JetBrains Mono', Consolas, monospace`
const SANS = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
const INK = '#2C3539'
const MUTED = '#8A8174'
const TERRACOTTA = '#B0603F'

const toBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'))

/**
 * App icon: full-bleed back wall (the OS applies its own mask), mark inside the central
 * ~64% so it survives Android's circular maskable crop and iOS's rounded square.
 */
async function appIcon(px: number) {
  const c = document.createElement('canvas')
  c.width = c.height = px
  const ctx = c.getContext('2d')!
  paintWall(ctx, px, px, px / 2, px / 2, px * 0.72)
  const v = squareView(0.24)
  await drawMark(ctx, v, 0, 0, px)
  return toBlob(c)
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, font: (size: number) => string, size: number, maxW: number) {
  for (let s = size; s > 8; s -= 1) {
    ctx.font = font(s)
    if (ctx.measureText(text).width <= maxW) return s
  }
  return 8
}

/** Share image: the mark and the wordmark side by side, centred as one group. */
async function ogImage() {
  const W = 1200
  const H = 630
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!

  // The mark is drawn into a square view; work out how wide it really is inside that square.
  const view = squareView(0.06)
  const markPx = 500
  const b = markBounds()
  const side = view.maxX - view.minX
  const markW = ((b.maxX - b.minX) / side) * markPx
  const markLeftInSquare = ((b.minX - view.minX) / side) * markPx

  // Size the text first so the whole group can be centred.
  const maxText = 560
  ctx.textBaseline = 'alphabetic'
  ctx.letterSpacing = '6px'
  const polySize = fitFont(ctx, 'POLY', (s) => `800 ${s}px ${GEO}`, 168, maxText)
  ctx.font = `800 ${polySize}px ${GEO}`
  const polyW = ctx.measureText('POLY').width
  ctx.letterSpacing = '0.22em'
  const runSize = fitFont(ctx, 'SPEEDRUN', (s) => `400 ${s}px ${MONO}`, 64, maxText)
  ctx.font = `400 ${runSize}px ${MONO}`
  const runW = ctx.measureText('SPEEDRUN').width
  ctx.letterSpacing = '0px'
  const tagSize = fitFont(ctx, TAGLINE, (s) => `500 ${s}px ${SANS}`, 27, maxText)
  ctx.font = `500 ${tagSize}px ${SANS}`
  const tagW = ctx.measureText(TAGLINE).width
  const textW = Math.max(polyW, runW, tagW)

  const gap = 72
  const left = (W - (markW + gap + textW)) / 2
  const mx = left - markLeftInSquare
  const my = (H - markPx) / 2
  paintWall(ctx, W, H, left + markW / 2, H / 2, 820)
  await drawMark(ctx, view, mx, my, markPx)

  const tx = left + markW + gap
  // Vertically centre the text block (cap height of POLY down to the tagline baseline).
  const polyCap = polySize * 0.72
  const runY = polyCap + runSize * 1.3
  const ruleY = runY + 42
  const tagY = ruleY + 22 + tagSize
  const top = (H - tagY) / 2

  ctx.fillStyle = INK
  ctx.letterSpacing = '6px'
  ctx.font = `800 ${polySize}px ${GEO}`
  ctx.fillText('POLY', tx - polySize * 0.03, top + polyCap)

  ctx.fillStyle = TERRACOTTA
  ctx.letterSpacing = '0.22em'
  ctx.font = `400 ${runSize}px ${MONO}`
  ctx.fillText('SPEEDRUN', tx, top + runY)

  ctx.fillStyle = look.GOLD
  ctx.fillRect(tx, top + ruleY, 64, 4)

  ctx.letterSpacing = '0px'
  ctx.fillStyle = MUTED
  ctx.font = `500 ${tagSize}px ${SANS}`
  ctx.fillText(TAGLINE, tx, top + tagY)
  return toBlob(c)
}

/** Header mark: transparent, trimmed to the mark, sized for about 30 px tall. */
function headerView(): View {
  const b = markBounds()
  const pad = 0.04
  return { minX: b.minX - pad, maxX: b.maxX + pad, minY: b.minY - pad, maxY: b.maxY + pad }
}

const ASSETS: Asset[] = [
  {
    name: 'favicon.svg',
    label: 'public/favicon.svg',
    make: async () => markSvg(squareView(0.07), { pxPerUnit: 32 / 4.6, background: look.BG, radius: 0.22 }),
  },
  { name: 'icon-512.png', label: 'public/icon-512.png', make: () => appIcon(512) },
  { name: 'icon-192.png', label: 'public/icon-192.png', make: () => appIcon(192) },
  { name: 'apple-touch-icon.png', label: 'public/apple-touch-icon.png', make: () => appIcon(180) },
  { name: 'og-image.png', label: 'public/og-image.png', make: ogImage },
  {
    name: 'markSvg.ts',
    label: 'src/brand/markSvg.ts',
    make: async () => {
      const v = headerView()
      const svg = markSvg(v, { pxPerUnit: 34 / (v.maxY - v.minY) })
      return (
        '// Generated by brand.html (npm run dev, then open /brand.html and Save all). Do not edit.\n' +
        `export const MARK_SVG = ${JSON.stringify(svg)}\n` +
        `export const MARK_ASPECT = ${((v.maxX - v.minX) / (v.maxY - v.minY)).toFixed(4)}\n`
      )
    },
  },
]

const results = new Map<string, Blob | string>()

async function renderAll() {
  const grid = document.getElementById('grid')!
  grid.innerHTML = ''
  await document.fonts.ready
  for (const a of ASSETS) {
    const out = await a.make()
    results.set(a.name, out)
    const card = document.createElement('figure')
    let el: HTMLElement
    if (typeof out === 'string' && a.name.endsWith('.svg')) {
      el = document.createElement('img')
      ;(el as HTMLImageElement).src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out)
    } else if (typeof out === 'string') {
      const m = out.match(/MARK_SVG = (".*")/)
      el = document.createElement('div')
      el.className = 'inline'
      el.innerHTML = m ? JSON.parse(m[1]) : ''
    } else {
      el = document.createElement('img')
      ;(el as HTMLImageElement).src = URL.createObjectURL(out)
    }
    el.dataset.asset = a.name
    card.append(el)
    const cap = document.createElement('figcaption')
    cap.textContent = `${a.label}${typeof out === 'string' ? ` · ${(out.length / 1024).toFixed(1)} KB` : ` · ${(out.size / 1024).toFixed(0)} KB`}`
    card.append(cap)
    grid.append(card)
  }
}

async function saveAll() {
  const log: string[] = []
  for (const a of ASSETS) {
    const body = results.get(a.name)
    if (body === undefined) continue
    const r = await fetch(`/__brand/save?name=${encodeURIComponent(a.name)}`, { method: 'POST', body })
    log.push(`${a.label}: ${r.ok ? 'saved' : `failed (${r.status})`}`)
  }
  document.getElementById('status')!.textContent = log.join(' · ')
  return log
}

document.getElementById('save')!.addEventListener('click', () => void saveAll())
const ready = renderAll()
Object.assign(window, { __brand: { ready, saveAll, results } })
