import * as THREE from 'three'
import * as look from '../game/look'
import { PIECES, PIVOT, TILT, pieceFaces, pieceGeometry } from './pMark'

/**
 * Renders the Poly Speedrun mark. Two outputs share one layout:
 *  - vector SVG (favicon, header): flat-shaded faces whose colours are sampled from a real
 *    render of the game's materials and lights, painter-sorted;
 *  - raster PNG (icons, share image): the beveled sculpture rendered by Three.js exactly as
 *    the game renders its sculptures, over the vector silhouette layer.
 * World units throughout; the camera looks down -z like the game's orthographic camera.
 */

export interface View {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString()

/** The tilted sculpture's faces, ready to project: rotated about the pivot. */
function tiltedFaces() {
  return PIECES.map((piece, index) => {
    const faces = pieceFaces(piece).map((f) => ({
      pts: f.pts.map((p) => p.clone().sub(PIVOT).applyQuaternion(TILT).add(PIVOT)),
      normal: f.normal.clone().applyQuaternion(TILT),
    }))
    const centre = new THREE.Vector3()
    faces.forEach((f) => f.pts.forEach((p) => centre.add(p)))
    centre.divideScalar(faces.reduce((n, f) => n + f.pts.length, 0))
    return { piece, index, faces, centre }
  })
}

/** Bounds of the tilted sculpture as drawn. */
export function markBounds(): View {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const add = (x: number, y: number, pad = 0) => {
    b.minX = Math.min(b.minX, x - pad)
    b.maxX = Math.max(b.maxX, x + pad)
    b.minY = Math.min(b.minY, y - pad)
    b.maxY = Math.max(b.maxY, y + pad)
  }
  tiltedFaces().forEach((p) => p.faces.forEach((f) => f.pts.forEach((v) => add(v.x, v.y, 0.06))))
  return b
}

/** A square view around the mark, with `pad` (fraction of the mark's size) on every side. */
export function squareView(pad: number): View {
  const b = markBounds()
  const cx = (b.minX + b.maxX) / 2
  const cy = (b.minY + b.maxY) / 2
  const half = (Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2) * (1 + pad * 2)
  return { minX: cx - half, maxX: cx + half, minY: cy - half, maxY: cy + half }
}

export function viewBox(v: View) {
  return `${fmt(v.minX)} ${fmt(-v.maxY)} ${fmt(v.maxX - v.minX)} ${fmt(v.maxY - v.minY)}`
}

// ---------------------------------------------------------------- Three.js scene

function makeCamera(v: View) {
  const cam = new THREE.OrthographicCamera(v.minX, v.maxX, v.maxY, v.minY, 0.1, 50)
  cam.position.set(0, 0, 10)
  cam.lookAt(0, 0, 0)
  return cam
}

function sculptureScene(flat: boolean, only?: number) {
  const scene = new THREE.Scene()
  look.addLights(scene)
  const materials = look.makeMaterials()
  const group = new THREE.Group()
  PIECES.forEach((piece, i) => {
    if (only !== undefined && only !== i) return
    group.add(new THREE.Mesh(pieceGeometry(piece, flat), materials[piece.material]))
  })
  // Tilt about the pivot.
  group.position.copy(PIVOT).negate()
  const pivot = new THREE.Group()
  pivot.position.copy(PIVOT)
  pivot.quaternion.copy(TILT)
  pivot.add(group)
  scene.add(pivot)
  return {
    scene,
    dispose() {
      group.children.forEach((m) => (m as THREE.Mesh).geometry.dispose())
      materials.forEach((m) => m.dispose())
    },
  }
}

let sharedRenderer: THREE.WebGLRenderer | null = null
function renderer() {
  if (!sharedRenderer) {
    sharedRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    sharedRenderer.setPixelRatio(1)
    sharedRenderer.setClearColor(0x000000, 0)
  }
  return sharedRenderer
}

/** The beveled sculpture rendered like the game renders it, on a transparent canvas. */
export function renderSculpture(v: View, px: number): HTMLCanvasElement {
  const r = renderer()
  r.setSize(px, px, false)
  const { scene, dispose } = sculptureScene(false)
  r.render(scene, makeCamera(v))
  dispose()
  const out = document.createElement('canvas')
  out.width = out.height = px
  out.getContext('2d')!.drawImage(r.domElement, 0, 0)
  return out
}

/**
 * The colour of every visible flat face, sampled from a real render of each piece alone with
 * the game's materials and lights. A convex piece never hides its own front faces, so the
 * pixel under a face's centroid is that face.
 */
function sampleFaceColours(v: View) {
  const px = 256
  const r = renderer()
  r.setSize(px, px, false)
  const cam = makeCamera(v)
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  ctx.canvas.width = ctx.canvas.height = px
  const colours = new Map<string, string>()
  tiltedFaces().forEach(({ index, faces }) => {
    const { scene, dispose } = sculptureScene(true, index)
    r.render(scene, cam)
    dispose()
    ctx.clearRect(0, 0, px, px)
    ctx.drawImage(r.domElement, 0, 0)
    faces.forEach((f, k) => {
      if (f.normal.z <= 1e-3) return
      const c = new THREE.Vector3()
      f.pts.forEach((p) => c.add(p))
      c.divideScalar(f.pts.length)
      const x = Math.round(((c.x - v.minX) / (v.maxX - v.minX)) * px)
      const y = Math.round(((v.maxY - c.y) / (v.maxY - v.minY)) * px)
      const d = ctx.getImageData(x, y, 1, 1).data
      colours.set(`${index}:${k}`, '#' + [d[0], d[1], d[2]].map((n) => n.toString(16).padStart(2, '0')).join(''))
    })
  })
  return colours
}

// ---------------------------------------------------------------- SVG layers

export interface LayerOptions {
  /** Intended display scale, so hairlines stay about a pixel wide. */
  pxPerUnit: number
}

let faceColourCache: Map<string, string> | null = null

// ---- visibility order for the flat faces

type P2 = [number, number]

function signedArea(poly: P2[]) {
  let a = 0
  poly.forEach(([x, y], i) => {
    const [nx, ny] = poly[(i + 1) % poly.length]
    a += x * ny - nx * y
  })
  return a / 2
}

/** Intersection of two convex polygons (Sutherland-Hodgman); both counter-clockwise. */
function clipConvex(subject: P2[], clip: P2[]): P2[] {
  let out = subject
  for (let i = 0; i < clip.length && out.length; i++) {
    const [ax, ay] = clip[i]
    const [bx, by] = clip[(i + 1) % clip.length]
    const side = ([x, y]: P2) => (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    const input = out
    out = []
    input.forEach((p, k) => {
      const q = input[(k + 1) % input.length]
      const sp = side(p)
      const sq = side(q)
      if (sp >= 0) out.push(p)
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq)
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
    })
  }
  return out
}

interface FlatFace {
  poly: P2[]
  colour: string
  normal: THREE.Vector3
  point: THREE.Vector3
  centreZ: number
}

/** Depth (z, larger is nearer the camera) of a face's plane under screen point (x, y). */
function depthAt(f: FlatFace, x: number, y: number) {
  const n = f.normal
  return f.point.z - (n.x * (x - f.point.x) + n.y * (y - f.point.y)) / n.z
}

/**
 * Orders faces back to front. Wherever two faces overlap on screen, the one whose plane is
 * nearer at the centre of the overlap is drawn later; the rest keep a stable depth order.
 */
function visibilityOrder(faces: FlatFace[]): FlatFace[] {
  const n = faces.length
  const after: number[][] = faces.map(() => [])
  const indegree = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const overlap = clipConvex(faces[i].poly, faces[j].poly)
      if (overlap.length < 3 || Math.abs(signedArea(overlap)) < 1e-5) continue
      const cx = overlap.reduce((s, p) => s + p[0], 0) / overlap.length
      const cy = overlap.reduce((s, p) => s + p[1], 0) / overlap.length
      const [back, front] = depthAt(faces[i], cx, cy) < depthAt(faces[j], cx, cy) ? [i, j] : [j, i]
      after[back].push(front)
      indegree[front]++
    }
  }
  const order: FlatFace[] = []
  const ready = faces.map((_, i) => i).filter((i) => indegree[i] === 0)
  const byDepth = (a: number, b: number) => faces[a].centreZ - faces[b].centreZ
  while (ready.length) {
    ready.sort(byDepth)
    const i = ready.shift()!
    order.push(faces[i])
    for (const j of after[i]) if (--indegree[j] === 0) ready.push(j)
  }
  // A cycle cannot happen with these non-intersecting blocks; if it ever did, append the rest.
  if (order.length < n) faces.forEach((f) => order.includes(f) || order.push(f))
  return order
}

/** The sculpture as flat polygons, in visibility order. */
export function sculptureLayer(o: LayerOptions) {
  // Colours depend only on the lighting and tilt, not the view, so sample once in a view that
  // holds the whole sculpture.
  faceColourCache ??= sampleFaceColours(squareView(0.05))
  const seam = fmt(0.6 / o.pxPerUnit)
  const faces: FlatFace[] = []
  tiltedFaces().forEach(({ index, faces: fs }) =>
    fs.forEach((f, k) => {
      if (f.normal.z <= 1e-3) return
      let poly = f.pts.map((p): P2 => [p.x, p.y])
      if (signedArea(poly) < 0) poly = poly.reverse()
      faces.push({
        poly,
        colour: faceColourCache!.get(`${index}:${k}`)!,
        normal: f.normal,
        point: f.pts[0],
        centreZ: f.pts.reduce((s, p) => s + p.z, 0) / f.pts.length,
      })
    }),
  )
  const parts = visibilityOrder(faces).map(({ poly, colour }) => {
    const pts = poly.map(([x, y]) => `${fmt(x)},${fmt(-y)}`).join(' ')
    return `<polygon points="${pts}" fill="${colour}" stroke="${colour}"/>`
  })
  return `<g stroke-width="${seam}" stroke-linejoin="round">${parts.join('')}</g>`
}

export function markSvg(v: View, o: LayerOptions & { background?: string; radius?: number; size?: number }) {
  const w = v.maxX - v.minX
  const bg = o.background
    ? `<rect x="${fmt(v.minX)}" y="${fmt(-v.maxY)}" width="${fmt(w)}" height="${fmt(v.maxY - v.minY)}" rx="${fmt((o.radius ?? 0) * w)}" fill="${o.background}"/>`
    : ''
  const size = o.size ? ` width="${o.size}" height="${o.size}"` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox(v)}"${size}>` +
    bg +
    sculptureLayer(o) +
    `</svg>`
  )
}

// ---------------------------------------------------------------- raster composition

/** Paints the game's back wall: a soft radial falloff, centred on (cx, cy). */
export function paintWall(ctx: CanvasRenderingContext2D, w: number, h: number, cx: number, cy: number, r: number) {
  ctx.fillStyle = look.BG
  ctx.fillRect(0, 0, w, h)
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
  g.addColorStop(0, look.WALL_CENTER)
  g.addColorStop(0.55, look.BG)
  g.addColorStop(1, look.WALL_EDGE)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
}

/** Draws the mark: the beveled sculpture, rendered like the game renders it. */
export async function drawMark(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, px: number) {
  // Supersample the 3D render, then let the canvas filter it down.
  const ss = renderSculpture(v, Math.min(4096, px * 3))
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(ss, x, y, px, px)
}
