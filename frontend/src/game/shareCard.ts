import { MARK_SVG } from '../brand/markSvg'
import * as look from './look'

/**
 * The result card image shared from the end-of-run screen: logo, puzzle, total time, streak
 * and PB, and the three splits as coloured tiles, in the game's palette.
 */

export type Tile = 'green' | 'yellow' | 'red'

export interface ShareCardData {
  /** "DAILY #12" or "PRACTICE · SEED abc". */
  label: string
  totalMs: number
  splits: { ms: number; tile: Tile; name: string }[]
  streak?: number
  pbMs?: number | null
  newPB?: boolean
}

const SIZE = 1080
const INK = '#2C3539'
const MUTED = '#8A8174'
const LINE = '#E2D8C7'
const PANEL = '#FAF7F1'
const TERRACOTTA = '#B0603F'
const TILE_COLORS: Record<Tile, string> = { green: '#5E9E6E', yellow: look.GOLD, red: TERRACOTTA }

// Canvas drops a whole font list it can't parse (Chrome rejects ui-monospace there), keeping the
// previous font. So set a safe list first, then the preferred one: if that fails, the safe one stays.
const GEO = `'Futura', 'Century Gothic', 'Avenir Next', 'Trebuchet MS', sans-serif`
const GEO_PREFERRED = `'Futura', 'Century Gothic', 'Avenir Next', 'Trebuchet MS', system-ui, sans-serif`
const MONO = `'SF Mono', Menlo, 'Cascadia Mono', Consolas, monospace`
const MONO_PREFERRED = `ui-monospace, 'SF Mono', Menlo, 'Cascadia Mono', Consolas, monospace`
const SANS = `-apple-system, 'Segoe UI', Roboto, sans-serif`
const SANS_PREFERRED = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`

function font(ctx: CanvasRenderingContext2D, spec: string, family: 'geo' | 'mono' | 'sans') {
  const [safe, preferred] =
    family === 'geo' ? [GEO, GEO_PREFERRED] : family === 'mono' ? [MONO, MONO_PREFERRED] : [SANS, SANS_PREFERRED]
  ctx.font = `${spec} ${safe}`
  ctx.font = `${spec} ${preferred}`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

const secs = (ms: number) => (ms / 1000).toFixed(2)

async function loadMark(): Promise<HTMLImageElement | null> {
  if (!MARK_SVG) return null
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(MARK_SVG)
  try {
    await img.decode()
    return img
  } catch {
    return null
  }
}

export async function renderShareCard(d: ShareCardData): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = c.height = SIZE
  const ctx = c.getContext('2d')!
  await document.fonts?.ready

  // Back wall, then the card panel.
  ctx.fillStyle = look.BG
  ctx.fillRect(0, 0, SIZE, SIZE)
  const wall = ctx.createRadialGradient(SIZE / 2, SIZE / 2, 0, SIZE / 2, SIZE / 2, SIZE * 0.75)
  wall.addColorStop(0, look.WALL_CENTER)
  wall.addColorStop(0.55, look.BG)
  wall.addColorStop(1, look.WALL_EDGE)
  ctx.fillStyle = wall
  ctx.fillRect(0, 0, SIZE, SIZE)

  const px = 70
  const pw = SIZE - px * 2
  ctx.save()
  ctx.shadowColor = 'rgba(44, 53, 57, 0.12)'
  ctx.shadowBlur = 50
  ctx.shadowOffsetY = 18
  roundRect(ctx, px, px, pw, pw, 44)
  ctx.fillStyle = PANEL
  ctx.fill()
  ctx.restore()
  ctx.lineWidth = 2
  ctx.strokeStyle = LINE
  roundRect(ctx, px, px, pw, pw, 44)
  ctx.stroke()

  const cx = SIZE / 2
  ctx.textBaseline = 'alphabetic'

  // Header: mark + POLY SPEEDRUN, centred as a group.
  const mark = await loadMark()
  const markH = 86
  const markW = mark ? (mark.naturalWidth / mark.naturalHeight) * markH : 0
  font(ctx, '800 58px', 'geo')
  ctx.letterSpacing = '3px'
  const polyW = ctx.measureText('POLY').width
  font(ctx, '400 40px', 'mono')
  ctx.letterSpacing = '9px'
  const runW = ctx.measureText('SPEEDRUN').width
  const gap1 = 22
  const gap2 = 18
  const headW = (mark ? markW + gap1 : 0) + polyW + gap2 + runW
  let hx = cx - headW / 2
  const headBase = 205
  if (mark) {
    ctx.drawImage(mark, hx, headBase - markH + 12, markW, markH)
    hx += markW + gap1
  }
  ctx.fillStyle = INK
  font(ctx, '800 58px', 'geo')
  ctx.letterSpacing = '3px'
  ctx.textAlign = 'left'
  ctx.fillText('POLY', hx, headBase)
  hx += polyW + gap2
  ctx.fillStyle = TERRACOTTA
  font(ctx, '400 40px', 'mono')
  ctx.letterSpacing = '9px'
  ctx.fillText('SPEEDRUN', hx, headBase)

  // Puzzle label.
  ctx.textAlign = 'center'
  ctx.letterSpacing = '7px'
  ctx.fillStyle = MUTED
  font(ctx, '500 30px', 'mono')
  ctx.fillText(d.label.toUpperCase(), cx, 290)

  // Total time.
  ctx.letterSpacing = '0px'
  ctx.fillStyle = INK
  font(ctx, '700 156px', 'mono')
  ctx.fillText(`${secs(d.totalMs)}s`, cx, 452)

  // Streak, PB, or a NEW PB badge.
  const bits: string[] = []
  if (d.streak) bits.push(`🔥 ${d.streak} day streak`)
  if (d.pbMs && !d.newPB) bits.push(`PB ${secs(d.pbMs)}s`)
  font(ctx, '500 34px', 'sans')
  const sub = bits.join('   ·   ')
  if (d.newPB) {
    const badge = 'NEW PB!'
    font(ctx, '800 28px', 'geo')
    ctx.letterSpacing = '4px'
    const bw = ctx.measureText(badge).width + 44
    font(ctx, '500 34px', 'sans')
    ctx.letterSpacing = '0px'
    const sw = sub ? ctx.measureText(sub).width + 28 : 0
    const startX = cx - (bw + sw) / 2
    roundRect(ctx, startX, 502, bw, 50, 25)
    ctx.fillStyle = look.GOLD
    ctx.fill()
    ctx.fillStyle = '#FFF8EA'
    font(ctx, '800 28px', 'geo')
    ctx.letterSpacing = '4px'
    ctx.textAlign = 'left'
    ctx.fillText(badge, startX + 22, 538)
    if (sub) {
      ctx.letterSpacing = '0px'
      ctx.fillStyle = MUTED
      font(ctx, '500 34px', 'sans')
      ctx.fillText(sub, startX + bw + 28, 539)
    }
    ctx.textAlign = 'center'
  } else if (sub) {
    ctx.fillStyle = MUTED
    ctx.fillText(sub, cx, 540)
  }

  // Splits.
  const rx0 = px + 80
  const rx1 = px + pw - 80
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(rx0, 600)
  ctx.lineTo(rx1, 600)
  ctx.stroke()
  d.splits.forEach((s, i) => {
    const y = 600 + i * 100
    const mid = y + 50
    roundRect(ctx, rx0, mid - 24, 48, 48, 10)
    ctx.fillStyle = TILE_COLORS[s.tile]
    ctx.fill()
    ctx.textAlign = 'left'
    ctx.letterSpacing = '0px'
    ctx.fillStyle = INK
    font(ctx, '700 40px', 'geo')
    const name = `Shape ${i + 1}`
    ctx.fillText(name, rx0 + 78, mid + 14)
    const nw = ctx.measureText(name).width
    ctx.fillStyle = MUTED
    font(ctx, 'italic 400 32px', 'sans')
    ctx.fillText(s.name, rx0 + 78 + nw + 18, mid + 13)
    ctx.textAlign = 'right'
    ctx.fillStyle = INK
    font(ctx, '600 44px', 'mono')
    ctx.fillText(`${secs(s.ms)}s`, rx1, mid + 15)
    ctx.strokeStyle = LINE
    ctx.beginPath()
    ctx.moveTo(rx0, y + 100)
    ctx.lineTo(rx1, y + 100)
    ctx.stroke()
  })

  // Footer.
  ctx.textAlign = 'center'
  ctx.fillStyle = TERRACOTTA
  ctx.letterSpacing = '4px'
  font(ctx, '500 34px', 'mono')
  ctx.fillText('polyspeedrun.com', cx, 965)

  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'))
}

export type ShareOutcome = 'shared' | 'copied-image' | 'copied-text' | 'cancelled' | 'failed'

const touchFirst = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/**
 * Shares the result: the image alone wherever images can be shared, the text only as a fallback.
 * Phones and tablets: the system share sheet. Desktop: the image to the clipboard.
 * Call it straight from the click handler: the share sheet needs the tap's user activation,
 * which is why the image is rendered ahead of time.
 */
export async function shareResult(text: string, image: File | null): Promise<ShareOutcome> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (touchFirst() && typeof nav.share === 'function') {
    const data: ShareData = image && nav.canShare?.({ files: [image] }) ? { files: [image] } : { text }
    try {
      await nav.share(data)
      return 'shared'
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return 'cancelled'
      // Otherwise fall through to the clipboard.
    }
  }
  if (image && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
      return 'copied-image'
    } catch {
      /* fall through to text */
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    return 'copied-text'
  } catch {
    return 'failed'
  }
}
