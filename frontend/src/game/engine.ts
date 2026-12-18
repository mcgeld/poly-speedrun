import * as THREE from 'three'
import { Sfx } from './audio'
import { mountHaptics, triggerHaptic } from './haptics'
import { makeRng, randomQuaternion } from './rng'
import { TargetOutline } from './targetOutline'
import { ROUNDS, SHAPE_RADIUS, buildShapeGroup, disposeShape, generateShape, type Shape } from './sculpture'
import * as look from './look'

export type Phase = 'ready' | 'playing' | 'snapping' | 'transition' | 'done'

export interface EngineState {
  phase: Phase
  round: number
  splits: number[]
  /** Closeness to the nearest valid target orientation, 0..1 (1 - angle / 90°). */
  match: number
  /** Angle in degrees to the nearest valid target orientation. */
  angleDeg: number
  /** Data URL of the target silhouette, for the small reference card. */
  targetThumb: string | null
}

export interface EngineCallbacks {
  onState: (s: EngineState) => void
  /** Run time in ms, called every frame while the clock runs. */
  onTime: (ms: number) => void
  onFinish: (splits: number[]) => void
}

// Palette
const BG = new THREE.Color(look.BG)
const WALL_CENTER = look.WALL_CENTER
const WALL_EDGE = look.WALL_EDGE
const SLATE = new THREE.Color(look.SLATE)
const SLATE_WARM = new THREE.Color(look.SLATE_WARM)
const GOLD = new THREE.Color(look.GOLD)
const GOLD_SOFT = new THREE.Color(look.GOLD_SOFT)
const AURA = new THREE.Color(look.AURA)
const RING_BASE = new THREE.Color(look.RING_BASE)
const OUTLINE_INK = new THREE.Color(look.OUTLINE_INK)

// Tuning
const MASK = 128
const EDGE_TOL = 1 // px of edge slack in the overlap score
// Alignment is the angle between the sculpture's rotation and the nearest valid target rotation.
// Every threshold below sits a fixed distance from SNAP_DEG: to make matching more or less
// forgiving, change SNAP_DEG and the cues keep their spacing.
export const SNAP_DEG = 10 // lock in at or under this whenever the sculpture is moving slowly
export const NEAR_DEG = SNAP_DEG + 12.5 // the foreground contour starts warming to gold here
const GLOW_FROM_DEG = SNAP_DEG + 12.5 // the "you're close" glow around the sculpture starts here...
const GLOW_FULL_DEG = SNAP_DEG + 0.5 // ...and is full here
const WARM_DEG = SNAP_DEG + 4.5 // crossing inside this plays a soft "warm" cue (once per approach)
const WARM_REARM_DEG = SNAP_DEG + 9.5 // ...and backing out past this arms it again
// A flipped candidate counts as a twin only if its silhouette really equals the target's.
const TWIN_MIN_OVERLAP = 0.99
const SNAP_MAX_SPEED = 2.5 // rad/s
const SNAP_MS = 320
const DRAG_GAIN = 1.25
const INERTIA_DAMPING = 4.5
const HOLD_MS = 650
const SHRINK_MS = 220
const GROW_MS = 300

const SIL_Z = -4.1

// Foreground target contour
const OUTLINE_Z = 6 // in front of the sculpture; depthTest is off anyway
const OUTLINE_PX = 1.75
const OUTLINE_PULSE_MS = 260
const OUTLINE_FADE_MS = 450
// Back-wall glow: copies of the target silhouette offset in a circle, drawn behind it.
const RING_R = 0.045 // crisp gold rim
const HALO_R = 0.1 // soft gold halo (breathes)
const AURA_R = 0.17 // wide pale aura (breathes most, flares on lock-in)
const RING_STEPS = 12
const AURA_STEPS = 16

function flatRoot(z: number) {
  const g = new THREE.Group()
  g.position.z = z
  g.scale.set(1, 1, 0.001) // flatten after rotation: an exact orthographic silhouette
  return g
}

/**
 * Software silhouette: rasterises triangles (local positions, flat xyz triples) rotated by q
 * into a MASK x MASK binary mask, bottom row first like a GPU read-back. Pure JS arithmetic,
 * so every device gets the same mask; GPU read-backs can differ by a pixel between devices,
 * and the daily puzzle's starting scramble depends on these masks.
 */
function rasterSilhouette(tris: Float32Array, q: THREE.Quaternion, half: number, out: Uint8Array) {
  out.fill(0)
  // Rotation matrix from the quaternion (column-major products written out).
  const { x, y, z, w } = q
  const m00 = 1 - 2 * (y * y + z * z), m01 = 2 * (x * y - z * w), m02 = 2 * (x * z + y * w)
  const m10 = 2 * (x * y + z * w), m11 = 1 - 2 * (x * x + z * z), m12 = 2 * (y * z - x * w)
  const scale = MASK / (2 * half)
  const toPx = (px: number, py: number, pz: number, i: number, buf: number[]) => {
    buf[i] = ((m00 * px + m01 * py + m02 * pz) + half) * scale
    buf[i + 1] = ((m10 * px + m11 * py + m12 * pz) + half) * scale
  }
  const v = [0, 0, 0, 0, 0, 0]
  for (let t = 0; t < tris.length; t += 9) {
    toPx(tris[t], tris[t + 1], tris[t + 2], 0, v)
    toPx(tris[t + 3], tris[t + 4], tris[t + 5], 2, v)
    toPx(tris[t + 6], tris[t + 7], tris[t + 8], 4, v)
    const [ax, ay, bx, by, cx, cy] = v
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (area === 0) continue
    const sign = area > 0 ? 1 : -1
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
    const x1 = Math.min(MASK - 1, Math.ceil(Math.max(ax, bx, cx)))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const y1 = Math.min(MASK - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let py = y0; py <= y1; py++) {
      const sy = py + 0.5
      for (let px = x0; px <= x1; px++) {
        const sx = px + 0.5
        const e0 = ((bx - ax) * (sy - ay) - (by - ay) * (sx - ax)) * sign
        const e1 = ((cx - bx) * (sy - by) - (cy - by) * (sx - bx)) * sign
        const e2 = ((ax - cx) * (sy - cy) - (ay - cy) * (sx - cx)) * sign
        if (e0 >= 0 && e1 >= 0 && e2 >= 0) out[py * MASK + px] = 1
      }
    }
  }
}

/** Binary max filter with a square window of radius r (separable: rows, then columns). */
function dilate(src: Uint8Array, dst: Uint8Array, tmp: Uint8Array, r: number) {
  for (let y = 0; y < MASK; y++) {
    const row = y * MASK
    for (let x = 0; x < MASK; x++) {
      let v = 0
      for (let k = Math.max(0, x - r), e = Math.min(MASK - 1, x + r); k <= e && !v; k++) v = src[row + k]
      tmp[row + x] = v
    }
  }
  for (let x = 0; x < MASK; x++) {
    for (let y = 0; y < MASK; y++) {
      let v = 0
      for (let k = Math.max(0, y - r), e = Math.min(MASK - 1, y + r); k <= e && !v; k++) v = tmp[k * MASK + x]
      dst[y * MASK + x] = v
    }
  }
}

const AXIS_X = new THREE.Vector3(1, 0, 0)
const AXIS_Y = new THREE.Vector3(0, 1, 0)
const AXIS_Z = new THREE.Vector3(0, 0, 1)

const easeOut = (t: number) => 1 - (1 - t) ** 3
const smoothstep = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

export class Engine {
  private renderer: THREE.WebGLRenderer
  private canvas: HTMLCanvasElement
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  private pivot = new THREE.Group()

  private silFill = flatRoot(SIL_Z)
  private silRing = flatRoot(SIL_Z - 0.1)
  private silHalo = flatRoot(SIL_Z - 0.2)
  private silAura = flatRoot(SIL_Z - 0.3)

  private maskScene = new THREE.Scene()
  private maskCam = new THREE.OrthographicCamera(
    -SHAPE_RADIUS * 1.03, SHAPE_RADIUS * 1.03, SHAPE_RADIUS * 1.03, -SHAPE_RADIUS * 1.03, 0.1, 100,
  )
  private maskPivot = new THREE.Group()
  private maskRT = new THREE.WebGLRenderTarget(MASK, MASK)
  private maskBuf = new Uint8Array(MASK * MASK * 4)
  private targetMask = new Uint8Array(MASK * MASK)
  private targetDil = new Uint8Array(MASK * MASK)
  private curMask = new Uint8Array(MASK * MASK)
  private curDil = new Uint8Array(MASK * MASK)
  private tmpMask = new Uint8Array(MASK * MASK)
  private edgeTol = EDGE_TOL
  /** The round's sculpture as triangles in pivot space, for the CPU silhouette. */
  private tris = new Float32Array(0)

  private materials: THREE.MeshStandardMaterial[]
  private fillMat = new THREE.MeshBasicMaterial({ color: SLATE.clone(), side: THREE.DoubleSide })
  private ringMat = new THREE.MeshBasicMaterial({ color: RING_BASE.clone(), side: THREE.DoubleSide })
  private haloMat = new THREE.MeshBasicMaterial({ color: RING_BASE.clone(), side: THREE.DoubleSide })
  private auraMat = new THREE.MeshBasicMaterial({ color: RING_BASE.clone(), side: THREE.DoubleSide })
  private pulsePhase = 0
  private pulse = 0
  private warmArmed = true
  private maskMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  private wallTex: THREE.CanvasTexture

  private sfx = new Sfx()
  private shape: Shape | null = null
  private qTarget = new THREE.Quaternion()
  /** qTarget plus any 180° flips of it that cast the identical silhouette. */
  private validTargets: THREE.Quaternion[] = []
  private closest = new THREE.Quaternion()
  private angleDeg = 180
  private key = ''
  private round = 0
  private phase: Phase = 'ready'
  private splits: number[] = []
  private roundStart = 0
  private match = 0
  private shownAngle = -1
  private glow = 0
  private prox = 0
  private outline: TargetOutline
  private outlineColor = new THREE.Color()
  private thumb: string | null = null

  private dragging = false
  /** Pointers on the canvas, in the order they went down. Two fingers twist; one drags. */
  private pointers = new Map<number, { x: number; y: number }>()
  /** Angle of the line between the two twisting fingers, or of the mouse around the centre. */
  private twistAt: number | null = null
  private p0 = new THREE.Vector3()
  private p1 = new THREE.Vector3()
  private w = new THREE.Vector3() // angular velocity, rad/s, world axes
  private lastMove = 0
  private dirty = true
  private arcR = 200

  private snapFrom = new THREE.Quaternion()
  private snapStart = 0
  private transStart = 0
  private transBuilt = false

  private raf = 0
  private last = 0
  private ro: ResizeObserver
  private host: HTMLElement
  private cb: EngineCallbacks

  constructor(host: HTMLElement, cb: EngineCallbacks) {
    this.host = host
    this.cb = cb
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.canvas = this.renderer.domElement
    this.canvas.style.width = '100%'
    this.canvas.style.height = '100%'
    this.canvas.style.display = 'block'
    this.canvas.style.touchAction = 'none'
    this.canvas.style.cursor = 'grab'
    host.appendChild(this.canvas)
    mountHaptics()

    this.scene.background = BG
    this.camera.position.set(0, 0, 10)
    this.camera.lookAt(0, 0, 0)

    look.addLights(this.scene)
    this.materials = look.makeMaterials()

    // Backdrop wall with a soft radial falloff.
    const wc = document.createElement('canvas')
    wc.width = wc.height = 512
    const g = wc.getContext('2d')!
    const grad = g.createRadialGradient(256, 256, 0, 256, 256, 256)
    grad.addColorStop(0, WALL_CENTER)
    grad.addColorStop(0.55, '#F4EFE6')
    grad.addColorStop(1, WALL_EDGE)
    g.fillStyle = grad
    g.fillRect(0, 0, 512, 512)
    this.wallTex = new THREE.CanvasTexture(wc)
    this.wallTex.colorSpace = THREE.SRGBColorSpace
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshBasicMaterial({ map: this.wallTex }))
    wall.position.z = -8
    this.scene.add(wall)

    this.scene.add(this.silAura, this.silHalo, this.silRing, this.silFill, this.pivot)

    this.maskScene.background = new THREE.Color(0x000000)
    this.maskCam.position.set(0, 0, 10)
    this.maskCam.lookAt(0, 0, 0)
    this.maskScene.add(this.maskPivot)

    this.outline = new TargetOutline(this.maskCam, OUTLINE_Z)
    this.scene.add(this.outline.mesh)

    this.canvas.addEventListener('pointerdown', this.onDown)
    this.canvas.addEventListener('pointermove', this.onMove)
    this.canvas.addEventListener('pointerup', this.onUp)
    this.canvas.addEventListener('pointercancel', this.onUp)
    this.canvas.addEventListener('lostpointercapture', this.onUp)
    this.canvas.addEventListener('contextmenu', this.onContextMenu)
    // iOS: cancelling the native touch stops Safari's own long-press / double-tap-and-hold
    // gestures (text magnifier, callout, selection) on the game. Pointer events still arrive.
    this.canvas.addEventListener('touchstart', this.onContextMenu, { passive: false })
    this.canvas.addEventListener('touchend', this.onContextMenu, { passive: false })

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()

    this.last = performance.now()
    this.raf = requestAnimationFrame(this.loop)
  }

  /** Start (or restart) a run for a puzzle key such as "daily:2026-12-14" or "seed:abc". */
  start(key: string) {
    this.key = key
    this.splits = []
    this.round = 0
    this.phase = 'ready'
    this.releasePointers()
    this.w.set(0, 0, 0)
    this.pivot.scale.setScalar(1)
    this.canvas.style.cursor = 'grab'
    this.buildRound(0)
    this.cb.onTime(0)
    this.emit()
  }

  /**
   * Show a run that is already finished (today's completed daily): the last shape, solved,
   * with the gold rim lit. Input does nothing in this state, so the run can't be replayed.
   */
  showSolved(key: string, totalMs: number) {
    this.key = key
    this.splits = []
    this.round = ROUNDS.length - 1
    this.releasePointers()
    this.w.set(0, 0, 0)
    this.pivot.scale.setScalar(1)
    this.buildRound(this.round)
    this.pivot.quaternion.copy(this.qTarget)
    this.closest.copy(this.qTarget)
    this.angleDeg = 0
    this.match = 1
    this.glow = 1
    this.snapStart = -1e9 // lock-in happened long ago: the foreground outline stays faded out
    this.phase = 'done'
    this.canvas.style.cursor = 'default'
    this.cb.onTime(totalMs)
    this.emit()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerup', this.onUp)
    this.canvas.removeEventListener('pointercancel', this.onUp)
    this.canvas.removeEventListener('lostpointercapture', this.onUp)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
    this.canvas.removeEventListener('touchstart', this.onContextMenu)
    this.canvas.removeEventListener('touchend', this.onContextMenu)
    if (this.shape) disposeShape(this.shape)
    this.materials.forEach((m) => m.dispose())
    ;[this.fillMat, this.ringMat, this.haloMat, this.auraMat, this.maskMat].forEach((m) => m.dispose())
    this.wallTex.dispose()
    this.maskRT.dispose()
    this.outline.dispose()
    this.renderer.dispose()
    this.sfx.dispose()
    this.canvas.remove()
  }

  // ------------------------------------------------------------------ rounds

  private clear(g: THREE.Object3D) {
    while (g.children.length) g.remove(g.children[0])
  }

  private buildRound(i: number) {
    if (this.shape) disposeShape(this.shape)
    ;[this.pivot, this.maskPivot, this.silFill, this.silRing, this.silHalo, this.silAura].forEach((g) =>
      this.clear(g),
    )

    const rng = makeRng(`${this.key}#${i}`)
    const shape = generateShape(rng, ROUNDS[i])
    this.shape = shape
    this.qTarget.copy(randomQuaternion(rng))

    this.pivot.add(buildShapeGroup(shape, (k) => this.materials[k]))
    this.maskPivot.add(buildShapeGroup(shape, () => this.maskMat))
    this.tris = this.collectTriangles()

    // Silhouette on the back plane, plus outline rings used for the gold glow.
    const silhouette = (root: THREE.Group, mat: THREE.Material, dx: number, dy: number) => {
      const offset = new THREE.Group()
      offset.position.set(dx, dy, 0)
      const rot = new THREE.Group()
      rot.quaternion.copy(this.qTarget)
      rot.add(buildShapeGroup(shape, () => mat))
      offset.add(rot)
      root.add(offset)
    }
    silhouette(this.silFill, this.fillMat, 0, 0)
    for (let k = 0; k < RING_STEPS; k++) {
      const a = (k / RING_STEPS) * Math.PI * 2
      silhouette(this.silRing, this.ringMat, Math.cos(a) * RING_R, Math.sin(a) * RING_R)
      silhouette(this.silHalo, this.haloMat, Math.cos(a) * HALO_R, Math.sin(a) * HALO_R)
    }
    for (let k = 0; k < AURA_STEPS; k++) {
      const a = (k / AURA_STEPS) * Math.PI * 2
      silhouette(this.silAura, this.auraMat, Math.cos(a) * AURA_R, Math.sin(a) * AURA_R)
    }
    this.warmArmed = true

    // Target mask for scoring, and a thumbnail of it for the HUD.
    this.renderMask(this.qTarget)
    this.outline.capture(this.renderer, this.maskScene, this.maskCam) // mask scene is posed at qTarget
    this.prox = 0
    this.thumb = this.makeThumb()
    rasterSilhouette(this.tris, this.qTarget, SHAPE_RADIUS * 1.03, this.targetMask)
    dilate(this.targetMask, this.targetDil, this.tmpMask, this.edgeTol)

    // Valid targets: 180° flips about the world axes are candidates, but under this camera a flip
    // about X or Y mirrors the silhouette and one about Z turns it upside down. So a flip only
    // counts when the shape (or its silhouette) is symmetric enough that its silhouette is truly
    // the same: checked once here against the target mask, never per frame.
    this.validTargets = [this.qTarget.clone()]
    for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) {
      const twin = new THREE.Quaternion().setFromAxisAngle(axis, Math.PI).multiply(this.qTarget)
      if (this.iou(twin) >= TWIN_MIN_OVERLAP) this.validTargets.push(twin)
    }

    // Scramble to a start far from every valid target, with a clearly different silhouette.
    let best: THREE.Quaternion | null = null
    let bestScore = Infinity
    for (let t = 0; t < 60; t++) {
      const q = randomQuaternion(rng)
      if (this.validTargets.some((v) => q.angleTo(v) < 1.3)) continue
      const m = this.iou(q)
      if (m < bestScore) {
        bestScore = m
        best = q
      }
      if (m < 0.5) break
    }
    this.pivot.quaternion.copy(best ?? randomQuaternion(rng))
    this.measure()
    this.glow = 0
    this.dirty = false
    this.applyFeedback()
  }

  /** Every triangle of the mask sculpture, in the pivot's own (unrotated) space. */
  private collectTriangles() {
    this.maskPivot.quaternion.identity()
    this.maskPivot.updateMatrixWorld(true)
    const toPivot = this.maskPivot.matrixWorld.clone().invert()
    const out: number[] = []
    const v = new THREE.Vector3()
    const m = new THREE.Matrix4()
    this.maskPivot.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      m.multiplyMatrices(toPivot, mesh.matrixWorld)
      const pos = mesh.geometry.getAttribute('position')
      const index = mesh.geometry.getIndex()
      const n = index ? index.count : pos.count
      for (let k = 0; k < n; k++) {
        v.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(m)
        out.push(v.x, v.y, v.z)
      }
    })
    return new Float32Array(out)
  }

  private renderMask(q: THREE.Quaternion) {
    this.maskPivot.quaternion.copy(q)
    this.renderer.setRenderTarget(this.maskRT)
    this.renderer.render(this.maskScene, this.maskCam)
    this.renderer.readRenderTargetPixels(this.maskRT, 0, 0, MASK, MASK, this.maskBuf)
    this.renderer.setRenderTarget(null)
  }

  /**
   * Used only when a shape is built (twin check, scramble), never per frame.
   * Silhouette overlap at rotation q against the target: an Intersection-over-Union where a
   * pixel counts as overlapping when the other mask is within EDGE_TOL pixels. Exact IoU on a
   * 128px mask drops below 96% after about 2 degrees of error, which is too strict to play.
   */
  private iou(q: THREE.Quaternion) {
    const cur = this.curMask
    rasterSilhouette(this.tris, q, SHAPE_RADIUS * 1.03, cur)
    dilate(cur, this.curDil, this.tmpMask, this.edgeTol)
    let hitA = 0
    let hitB = 0
    let areaA = 0
    let areaB = 0
    for (let p = 0; p < MASK * MASK; p++) {
      const a = cur[p]
      const b = this.targetMask[p]
      areaA += a
      areaB += b
      hitA += a & this.targetDil[p]
      hitB += b & this.curDil[p]
    }
    return areaA + areaB ? (hitA + hitB) / (areaA + areaB) : 0
  }

  private makeThumb() {
    const c = document.createElement('canvas')
    c.width = c.height = MASK
    const g = c.getContext('2d')!
    const img = g.createImageData(MASK, MASK)
    for (let y = 0; y < MASK; y++) {
      for (let x = 0; x < MASK; x++) {
        const src = (y * MASK + x) * 4
        const dst = ((MASK - 1 - y) * MASK + x) * 4 // render targets are bottom-up
        if (this.maskBuf[src] > 127) {
          img.data[dst] = 0x2c
          img.data[dst + 1] = 0x35
          img.data[dst + 2] = 0x39
          img.data[dst + 3] = 255
        }
      }
    }
    g.putImageData(img, 0, 0)
    return c.toDataURL()
  }

  // ------------------------------------------------------------------ input

  private toSphere(clientX: number, clientY: number, out: THREE.Vector3) {
    const r = this.canvas.getBoundingClientRect()
    const x = (clientX - (r.left + r.width / 2)) / this.arcR
    const y = (r.top + r.height / 2 - clientY) / this.arcR
    const d = x * x + y * y
    // Holroyd's arcball: a sphere in the middle blending into a hyperbolic sheet at the
    // rim, so dragging near the edge rolls the sculpture smoothly.
    const z = d <= 0.5 ? Math.sqrt(1 - d) : 0.5 / Math.sqrt(d)
    return out.set(x, y, z).normalize()
  }

  // A long press (touch) or right-click would open a menu and cancel the drag; on iOS the
  // native touch would start Safari's own gestures. The game only needs pointer events.
  private onContextMenu = (e: Event) => e.preventDefault()

  private onDown = (e: PointerEvent) => {
    this.sfx.unlock()
    if (this.phase === 'ready') {
      this.phase = 'playing'
      this.roundStart = performance.now()
      this.emit()
    }
    if (this.phase !== 'playing' || this.pointers.has(e.pointerId)) return
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      this.canvas.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    this.dragging = true
    this.canvas.style.cursor = 'grabbing'
    this.w.set(0, 0, 0)
    this.lastMove = e.timeStamp
    this.regrip()
  }

  /** Re-anchor the gesture after a finger goes down or lifts, so nothing jumps. */
  private regrip() {
    const pts = [...this.pointers.values()]
    if (pts.length >= 2) {
      this.twistAt = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x)
    } else if (pts.length === 1) {
      this.toSphere(pts[0].x, pts[0].y, this.p0)
      this.twistAt = null
    }
  }

  private releasePointers() {
    for (const id of this.pointers.keys()) {
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id)
    }
    this.pointers.clear()
    this.twistAt = null
    this.dragging = false
    this.canvas.style.cursor = 'grab'
  }

  private axis = new THREE.Vector3()
  private dq = new THREE.Quaternion()
  private static readonly Z = new THREE.Vector3(0, 0, 1)

  /** Turn by `delta` radians about the axis pointing out of the screen (counter-clockwise > 0). */
  private twist(delta: number, timeStamp: number) {
    if (Math.abs(delta) < 1e-6) return
    this.dq.setFromAxisAngle(Engine.Z, delta)
    this.pivot.quaternion.premultiply(this.dq).normalize()
    const dt = Math.max(0.004, (timeStamp - this.lastMove) / 1000)
    this.w.lerp(this.axis.copy(Engine.Z).multiplyScalar(delta / dt), 0.6)
    this.dirty = true
  }

  /** Screen angles grow clockwise (y points down); return the change as a counter-clockwise turn. */
  private static turnBetween(from: number, to: number) {
    let d = to - from
    if (d > Math.PI) d -= 2 * Math.PI
    else if (d < -Math.PI) d += 2 * Math.PI
    return -d
  }

  private onMove = (e: PointerEvent) => {
    const pt = this.pointers.get(e.pointerId)
    if (!pt || this.phase !== 'playing') return
    pt.x = e.clientX
    pt.y = e.clientY
    const pts = [...this.pointers.values()]
    const ids = [...this.pointers.keys()]

    if (pts.length >= 2) {
      // Two fingers: rotate like turning a photo, about the axis pointing at the player.
      if (e.pointerId !== ids[0] && e.pointerId !== ids[1]) return
      const a = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x)
      if (this.twistAt !== null) this.twist(Engine.turnBetween(this.twistAt, a), e.timeStamp)
      this.twistAt = a
    } else if (e.shiftKey || e.ctrlKey || e.altKey || (e.buttons & 2) !== 0) {
      // Mouse twist (Shift / Ctrl / Option-drag, or right-drag): turn around the screen centre.
      const r = this.canvas.getBoundingClientRect()
      const dx = e.clientX - (r.left + r.width / 2)
      const dy = e.clientY - (r.top + r.height / 2)
      const a = Math.atan2(dy, dx)
      // Too close to the centre the angle swings wildly; hold still there.
      if (dx * dx + dy * dy > 24 * 24) {
        if (this.twistAt !== null) this.twist(Engine.turnBetween(this.twistAt, a), e.timeStamp)
        this.twistAt = a
      } else {
        this.twistAt = null
      }
      this.toSphere(e.clientX, e.clientY, this.p0)
    } else {
      this.twistAt = null
      this.toSphere(e.clientX, e.clientY, this.p1)
      this.axis.crossVectors(this.p0, this.p1)
      const len = this.axis.length()
      if (len > 1e-6) {
        const angle = Math.acos(THREE.MathUtils.clamp(this.p0.dot(this.p1), -1, 1)) * DRAG_GAIN
        this.axis.divideScalar(len)
        this.dq.setFromAxisAngle(this.axis, angle)
        this.pivot.quaternion.premultiply(this.dq).normalize()
        const dt = Math.max(0.004, (e.timeStamp - this.lastMove) / 1000)
        this.w.lerp(this.axis.clone().multiplyScalar(angle / dt), 0.6)
        this.dirty = true
      }
      this.p0.copy(this.p1)
    }
    this.lastMove = e.timeStamp
    // Check for a snap here, inside the gesture, as well as in the frame loop: iOS only plays
    // the haptic tick when it is triggered from a user-gesture handler.
    if (this.dirty) {
      this.measure()
      if (this.angleDeg <= SNAP_DEG && this.w.length() < SNAP_MAX_SPEED) this.beginSnap(performance.now())
    }
  }

  private onUp = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return
    this.pointers.delete(e.pointerId)
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
    if (this.pointers.size > 0) {
      // A finger lifted mid-gesture: carry on with the rest, without a fling.
      this.w.set(0, 0, 0)
      this.regrip()
      return
    }
    this.dragging = false
    this.twistAt = null
    this.canvas.style.cursor = 'grab'
    if (e.timeStamp - this.lastMove > 80) this.w.set(0, 0, 0)
    // Same rule as everywhere else (letting go is never worth extra slack). Checked here too
    // only so that, being a gesture, it lets iOS play the haptic.
    if (this.phase === 'playing') {
      if (this.dirty) this.measure()
      if (this.angleDeg <= SNAP_DEG && this.w.length() < SNAP_MAX_SPEED) this.beginSnap(performance.now())
    }
  }

  /** Angle to the nearest valid target. Cheap: a few quaternion dot products. */
  private measure() {
    let best = Infinity
    for (const v of this.validTargets) {
      const a = this.pivot.quaternion.angleTo(v) // handles q / -q (same rotation)
      if (a < best) {
        best = a
        this.closest.copy(v)
      }
    }
    this.angleDeg = THREE.MathUtils.radToDeg(best)
    this.match = 1 - Math.min(this.angleDeg, 90) / 90
    // "You're close": a soft cue the first time you get warm, re-armed once you back away.
    // measure() also runs inside pointermove, so on iOS the haptic tick is allowed.
    if (this.phase === 'playing') {
      if (this.warmArmed && this.angleDeg <= WARM_DEG && this.angleDeg > SNAP_DEG) {
        this.warmArmed = false
        this.sfx.warm(1 + this.round * 0.12)
        triggerHaptic('near')
      } else if (this.angleDeg > WARM_REARM_DEG) {
        this.warmArmed = true
      }
    }
    this.dirty = false
    if (Math.round(this.angleDeg) !== this.shownAngle) this.emit()
  }

  // ------------------------------------------------------------------ loop

  private resize() {
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    const aspect = w / h
    let halfH = 2.9
    if (aspect * halfH < 2.45) halfH = 2.45 / aspect
    this.camera.left = -halfH * aspect
    this.camera.right = halfH * aspect
    this.camera.top = halfH
    this.camera.bottom = -halfH
    this.camera.updateProjectionMatrix()
    const pxPerUnit = h / (2 * halfH)
    this.arcR = SHAPE_RADIUS * pxPerUnit * 1.15
    this.outline.setScale(pxPerUnit)
  }

  private elapsed(now: number) {
    const done = this.splits.reduce((a, b) => a + b, 0)
    return this.phase === 'playing' ? done + Math.max(0, now - this.roundStart) : done
  }

  private emit() {
    this.shownAngle = Math.round(this.angleDeg)
    this.cb.onState({
      phase: this.phase,
      round: this.round,
      splits: this.splits.slice(),
      match: this.match,
      angleDeg: this.angleDeg,
      targetThumb: this.thumb,
    })
  }

  /** Moves the offset copies of a glow layer to radius r (they sit on a circle). */
  private setLayerRadius(root: THREE.Group, r: number) {
    const n = root.children.length
    root.children.forEach((child, k) => {
      const a = (k / n) * Math.PI * 2
      child.position.set(Math.cos(a) * r, Math.sin(a) * r, 0)
    })
  }

  private applyFeedback(flare = 0) {
    const g = this.glow
    const p = this.pulse
    this.ringMat.color.copy(RING_BASE).lerp(GOLD, g)
    this.haloMat.color.copy(RING_BASE).lerp(GOLD_SOFT, g * (0.6 + 0.4 * p))
    this.auraMat.color.copy(RING_BASE).lerp(AURA, g * (0.45 + 0.55 * p))
    // The soft layers breathe outward with the pulse, and flare wide on lock-in.
    this.setLayerRadius(this.silHalo, HALO_R * (0.85 + 0.3 * p * g) + 0.06 * flare)
    this.setLayerRadius(this.silAura, AURA_R * (0.8 + 0.45 * p * g) + 0.16 * flare)
    this.silRing.visible = g > 0.01
    this.silHalo.visible = g > 0.01
    this.silAura.visible = g > 0.01
    this.fillMat.color.copy(SLATE).lerp(SLATE_WARM, g)
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(0.05, (now - this.last) / 1000)
    this.last = now

    if (this.phase === 'playing') {
      if (!this.dragging && this.w.lengthSq() > 0) {
        const speed = this.w.length()
        this.dq.setFromAxisAngle(this.axis.copy(this.w).divideScalar(speed), speed * dt)
        this.pivot.quaternion.premultiply(this.dq).normalize()
        this.w.multiplyScalar(Math.exp(-INERTIA_DAMPING * dt))
        if (this.w.length() < 0.05) this.w.set(0, 0, 0)
        this.dirty = true
      }
      if (this.dirty) this.measure()
      const stillHeld = this.dragging && performance.now() - this.lastMove > 60
      const speed = stillHeld ? 0 : this.w.length()
      if (this.angleDeg <= SNAP_DEG && speed < SNAP_MAX_SPEED) this.beginSnap(now)
      this.cb.onTime(this.elapsed(now))
    }

    if (this.phase === 'snapping') {
      const t = THREE.MathUtils.clamp((now - this.snapStart) / SNAP_MS, 0, 1)
      this.pivot.quaternion.slerpQuaternions(this.snapFrom, this.closest, easeOut(t))
      this.pivot.scale.setScalar(1 + 0.05 * Math.sin(Math.PI * t))
      if (t >= 1) this.finishSnap(now)
    }

    if (this.phase === 'transition') {
      const t = now - this.transStart
      if (t < HOLD_MS) {
        this.pivot.scale.setScalar(1)
      } else if (t < HOLD_MS + SHRINK_MS) {
        this.pivot.scale.setScalar(Math.max(0.001, 1 - easeOut((t - HOLD_MS) / SHRINK_MS)))
      } else {
        if (!this.transBuilt) {
          this.transBuilt = true
          this.round++
          this.buildRound(this.round)
          this.sfx.tick()
          this.emit()
        }
        const k = Math.min(1, (t - HOLD_MS - SHRINK_MS) / GROW_MS)
        this.pivot.scale.setScalar(Math.max(0.001, easeOut(k)))
        if (k >= 1) {
          this.phase = 'playing'
          this.roundStart = performance.now()
          this.w.set(0, 0, 0)
          this.emit()
        }
      }
    }

    // Gold outline eases in as alignment improves; full glow once solved.
    const solved = this.phase === 'snapping' || this.phase === 'done' ||
      (this.phase === 'transition' && !this.transBuilt)
    const target = solved ? 1 : 1 - smoothstep(GLOW_FULL_DEG, GLOW_FROM_DEG, this.angleDeg)
    this.glow += (target - this.glow) * Math.min(1, dt * 10)
    // Breathing pulse, quicker the closer you are ("warmer, warmer..."); steady once solved.
    this.pulsePhase += dt * Math.PI * 2 * THREE.MathUtils.lerp(1.1, 2.8, this.glow)
    this.pulse = solved ? 1 : 0.5 + 0.5 * Math.sin(this.pulsePhase)
    const flare = solved ? Math.max(0, 1 - Math.max(0, now - this.snapStart) / 700) : 0
    this.applyFeedback(easeOut(flare))
    this.updateOutline(now, dt, solved)

    this.renderer.render(this.scene, this.camera)
  }

  /**
   * Foreground contour: a subtle charcoal line while searching, warming to gold as the
   * match nears; on lock-in it pulses once and fades so the solved sculpture stands clear.
   */
  private updateOutline(now: number, dt: number, solved: boolean) {
    const target = solved ? 1 : 1 - smoothstep(SNAP_DEG, NEAR_DEG, this.angleDeg)
    this.prox += (target - this.prox) * Math.min(1, dt * 10)
    let gold = this.prox
    let width = OUTLINE_PX + 0.6 * this.pulse * this.prox
    let opacity = THREE.MathUtils.lerp(0.4, 0.8, this.prox) + 0.15 * this.pulse * this.prox

    if (solved) {
      const t = Math.max(0, now - this.snapStart)
      gold = 1
      if (t < OUTLINE_PULSE_MS) {
        const k = Math.sin((Math.PI * t) / OUTLINE_PULSE_MS)
        width = OUTLINE_PX + 1.75 * k
        opacity = 0.8 + 0.2 * k
      } else {
        opacity = 0.8 * (1 - easeOut(Math.min(1, (t - OUTLINE_PULSE_MS) / OUTLINE_FADE_MS)))
      }
    } else if (this.phase === 'transition') {
      // The next shape is growing in: fade its contour in with it.
      opacity *= THREE.MathUtils.clamp((now - this.transStart - HOLD_MS - SHRINK_MS) / GROW_MS, 0, 1)
    }

    this.outlineColor.copy(OUTLINE_INK).lerp(GOLD, gold)
    this.outline.set(width, this.outlineColor, opacity)
  }

  private beginSnap(now: number) {
    // Splits use performance.now(), like roundStart. The frame loop's timestamp marks the start of
    // the frame, so it can be a few ms earlier than a pointerdown handled during that frame.
    this.splits.push(Math.max(0, performance.now() - this.roundStart))
    this.phase = 'snapping'
    this.snapStart = now
    this.snapFrom.copy(this.pivot.quaternion)
    // Ease onto whichever valid target the player found (this.closest, set by measure()).
    this.releasePointers()
    this.w.set(0, 0, 0)
    this.sfx.chime(1 + this.round * 0.12)
    triggerHaptic(this.round >= ROUNDS.length - 1 ? 'finish' : 'snap')
    this.cb.onTime(this.elapsed(now))
    this.emit()
  }

  private finishSnap(now: number) {
    this.pivot.scale.setScalar(1)
    this.pivot.quaternion.copy(this.closest)
    this.angleDeg = 0
    this.match = 1
    if (this.round >= ROUNDS.length - 1) {
      this.phase = 'done'
      this.sfx.finish()
      this.emit()
      this.cb.onFinish(this.splits.slice())
    } else {
      this.phase = 'transition'
      this.transStart = now
      this.transBuilt = false
      this.emit()
    }
  }
}
