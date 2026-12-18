import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { BOX_BEVEL, WEDGE_BEVEL } from './look'
import { range, type Rng } from './rng'

export type PartKind = 'box' | 'beam' | 'cylinder' | 'wedge'

export interface RoundSpec {
  label: string
  kinds: PartKind[]
  /** Split colours in the result and share card, in seconds: up to `green` is 🟩, up to `yellow` is 🟨, slower is 🟥. */
  green: number
  yellow: number
}

/**
 * Easiest first. More pieces means more landmarks to line up, so the busiest sculpture is the
 * warmup and the sparse three-piece one, with the fewest visual clues, comes last.
 */
export const ROUNDS: RoundSpec[] = [
  { label: 'Warmup', kinds: ['box', 'wedge', 'beam', 'wedge', 'cylinder', 'box'], green: 10, yellow: 20 },
  { label: 'Standard', kinds: ['box', 'beam', 'box', 'cylinder', 'beam'], green: 15, yellow: 30 },
  { label: 'Tricky', kinds: ['box', 'beam', 'box'], green: 20, yellow: 40 },
]

export interface Part {
  geometry: THREE.BufferGeometry
  material: number
  position: THREE.Vector3
  quaternion: THREE.Quaternion
}

export interface Shape {
  parts: Part[]
  center: THREE.Vector3
  scale: number
}

/** Every sculpture is scaled so its farthest vertex is this far from its centre. */
export const SHAPE_RADIUS = 2

interface Piece {
  geometry: THREE.BufferGeometry
  /** Local axis along the piece's longest dimension, and its half length. */
  axis: THREE.Vector3
  halfLen: number
}

function makePiece(kind: PartKind, rng: Rng): Piece {
  switch (kind) {
    case 'box': {
      const w = range(rng, 0.8, 1.5)
      const h = range(rng, 0.6, 1.3)
      const d = range(rng, 0.6, 1.2)
      return {
        geometry: new RoundedBoxGeometry(w, h, d, 3, BOX_BEVEL),
        axis: new THREE.Vector3(1, 0, 0),
        halfLen: w / 2,
      }
    }
    case 'beam': {
      const len = range(rng, 2.1, 2.9)
      const a = range(rng, 0.3, 0.46)
      const b = range(rng, 0.3, 0.52)
      return {
        geometry: new RoundedBoxGeometry(len, a, b, 3, BOX_BEVEL * 0.9),
        axis: new THREE.Vector3(1, 0, 0),
        halfLen: len / 2,
      }
    }
    case 'cylinder': {
      const r = range(rng, 0.26, 0.42)
      const h = range(rng, 1.3, 2.1)
      return {
        geometry: new THREE.CylinderGeometry(r, r, h, 40, 1),
        axis: new THREE.Vector3(0, 1, 0),
        halfLen: h / 2,
      }
    }
    case 'wedge': {
      const a = range(rng, 1.1, 1.7)
      const b = range(rng, 0.8, 1.4)
      const shape = new THREE.Shape()
      shape.moveTo(0, 0)
      shape.lineTo(a, 0)
      shape.lineTo(0, b)
      shape.closePath()
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: range(rng, 0.4, 0.75),
        bevelEnabled: true,
        bevelSize: WEDGE_BEVEL,
        bevelThickness: WEDGE_BEVEL,
        bevelSegments: 2,
      })
      geometry.center()
      geometry.computeVertexNormals()
      return { geometry, axis: new THREE.Vector3(1, 0, 0), halfLen: a / 2 }
    }
  }
}

/** Architectural angles: mostly square or 45-degree turns, sometimes free. */
function pickAngle(rng: Rng): number {
  const r = rng()
  if (r < 0.3) return 0
  if (r < 0.5) return Math.PI / 2
  if (r < 0.65) return Math.PI / 4
  if (r < 0.8) return -Math.PI / 4
  return range(rng, -Math.PI, Math.PI)
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * An asymmetrical cluster of intersecting primitives. Each new piece is placed so that a
 * point inside an earlier piece lies on its own long axis, which guarantees the cluster
 * is welded together.
 */
export function generateShape(rng: Rng, spec: RoundSpec): Shape {
  const kinds = [spec.kinds[0], ...shuffle(spec.kinds.slice(1), rng)]
  const parts: Part[] = []
  const boxes: THREE.Box3[] = []
  let lastMat = -1

  kinds.forEach((kind, i) => {
    const piece = makePiece(kind, rng)
    piece.geometry.computeBoundingBox()
    const quaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(pickAngle(rng), pickAngle(rng), pickAngle(rng)),
    )
    const position = new THREE.Vector3()

    if (i > 0) {
      const ai = Math.floor(rng() * parts.length)
      const anchor = parts[ai]
      const bb = boxes[ai]
      // A point inside the anchor, biased toward its ends so the cluster spreads out.
      const local = new THREE.Vector3(
        THREE.MathUtils.lerp(bb.min.x, bb.max.x, 0.5 + 0.42 * Math.sign(rng() - 0.5) * Math.sqrt(rng())),
        THREE.MathUtils.lerp(bb.min.y, bb.max.y, 0.5 + 0.42 * (rng() * 2 - 1)),
        THREE.MathUtils.lerp(bb.min.z, bb.max.z, 0.5 + 0.42 * (rng() * 2 - 1)),
      )
      const world = local.applyQuaternion(anchor.quaternion).add(anchor.position)
      const along = piece.axis.clone().applyQuaternion(quaternion)
      const t = range(rng, -0.65, 0.65) * piece.halfLen
      position.copy(world).addScaledVector(along, t)
    }

    let mat = i === 0 ? 0 : Math.floor(rng() * 3)
    if (mat === lastMat) mat = (mat + 1 + Math.floor(rng() * 2)) % 3
    lastMat = mat

    parts.push({ geometry: piece.geometry, material: mat, position, quaternion })
    boxes.push(piece.geometry.boundingBox!.clone())
  })

  // Centre on the bounding-box centre and normalise the size.
  const v = new THREE.Vector3()
  const box = new THREE.Box3()
  const worldVerts: THREE.Vector3[] = []
  for (const p of parts) {
    const pos = p.geometry.getAttribute('position')
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyQuaternion(p.quaternion).add(p.position)
      box.expandByPoint(v)
      worldVerts.push(v.clone())
    }
  }
  const center = box.getCenter(new THREE.Vector3())
  let radius = 0
  for (const w of worldVerts) radius = Math.max(radius, w.distanceTo(center))
  return { parts, center, scale: SHAPE_RADIUS / radius }
}

/** Builds the sculpture's meshes, centred on the origin, with the given material per part. */
export function buildShapeGroup(shape: Shape, material: (index: number) => THREE.Material): THREE.Group {
  const outer = new THREE.Group()
  outer.scale.setScalar(shape.scale)
  const inner = new THREE.Group()
  inner.position.copy(shape.center).negate()
  outer.add(inner)
  for (const p of shape.parts) {
    const mesh = new THREE.Mesh(p.geometry, material(p.material))
    mesh.position.copy(p.position)
    mesh.quaternion.copy(p.quaternion)
    inner.add(mesh)
  }
  return outer
}

export function disposeShape(shape: Shape) {
  for (const p of shape.parts) p.geometry.dispose()
}
