import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { BOX_BEVEL, WEDGE_BEVEL } from '../game/look'

/**
 * The Poly Speedrun "P": two of the game's pieces, a rounded beam for the stem and a beveled
 * wedge for the bowl, in the game's materials.
 * Coordinates are world units, x right, y up; the camera looks down -z like the game's.
 */

type Vec2 = [number, number]

export interface MarkPiece {
  kind: 'box' | 'wedge'
  /** Front profile: a box's [x0, y0, x1, y1], or a wedge's three corners. */
  profile: number[] | Vec2[]
  /** Centre depth and thickness along z. */
  z: number
  depth: number
  /** Index into look.MATERIAL_COLORS: 0 sandstone, 1 cedar, 2 cream. */
  material: number
}

export const PIECES: MarkPiece[] = [
  // The stem: one straight sandstone beam.
  { kind: 'box', profile: [-1.0, -1.6, -0.3, 1.6], z: 0, depth: 1.0, material: 0 },
  // The bowl: one cedar triangle, a wedge pointing right off the top of the stem, set forward.
  { kind: 'wedge', profile: [[-0.3, 1.6], [1.25, 0.5], [-0.3, -0.6]], z: 0.12, depth: 0.84, material: 1 },
]

/** The 3D tilt: about 24 degrees off the straight-on view, showing the top and right faces. */
export const TILT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.27, -0.34, 0.03, 'XYZ'))

function wedgeShape(pts: Vec2[], inset: number) {
  // Shrink the triangle toward its centroid by the bevel size, so the bevel grows it back
  // to the drawn profile and the wedge's silhouette lines up with the outline exactly.
  const cx = (pts[0][0] + pts[1][0] + pts[2][0]) / 3
  const cy = (pts[0][1] + pts[1][1] + pts[2][1]) / 3
  const shape = new THREE.Shape()
  pts.forEach(([x, y], i) => {
    const dx = x - cx
    const dy = y - cy
    const len = Math.hypot(dx, dy)
    // Distance from a corner to the inset corner, for an inset of `inset` along both edges.
    const k = len === 0 ? 0 : Math.max(0, len - inset * 2) / len
    const px = cx + dx * k
    const py = cy + dy * k
    if (i === 0) shape.moveTo(px, py)
    else shape.lineTo(px, py)
  })
  shape.closePath()
  return shape
}

/** Builds one piece's mesh geometry: beveled like the game's (`flat` = sharp edges, for the SVG). */
export function pieceGeometry(p: MarkPiece, flat = false): THREE.BufferGeometry {
  if (p.kind === 'box') {
    const [x0, y0, x1, y1] = p.profile as number[]
    const g = flat
      ? new THREE.BoxGeometry(x1 - x0, y1 - y0, p.depth)
      : new RoundedBoxGeometry(x1 - x0, y1 - y0, p.depth, 3, BOX_BEVEL)
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, p.z)
    return g
  }
  const pts = p.profile as Vec2[]
  const bevel = flat ? 0 : WEDGE_BEVEL
  const depth = p.depth - bevel * 2
  const g = new THREE.ExtrudeGeometry(wedgeShape(pts, bevel), {
    depth,
    bevelEnabled: !flat,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
  })
  g.translate(0, 0, p.z - depth / 2)
  g.computeVertexNormals()
  return g
}

/** The polygon faces of a piece with sharp edges, as 3D loops with outward normals. */
export function pieceFaces(p: MarkPiece): { pts: THREE.Vector3[]; normal: THREE.Vector3 }[] {
  const zf = p.z + p.depth / 2
  const zb = p.z - p.depth / 2
  let ring: Vec2[]
  if (p.kind === 'box') {
    const [x0, y0, x1, y1] = p.profile as number[]
    ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  } else {
    ring = [...(p.profile as Vec2[])]
  }
  // Make the ring counter-clockwise so side normals point outward.
  let area = 0
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]
    area += x * ny - nx * y
  })
  if (area < 0) ring.reverse()

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const faces = [
    { pts: ring.map(([x, y]) => v(x, y, zf)), normal: v(0, 0, 1) },
    { pts: [...ring].reverse().map(([x, y]) => v(x, y, zb)), normal: v(0, 0, -1) },
  ]
  ring.forEach(([x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]
    const normal = v(ny - y, -(nx - x), 0).normalize()
    faces.push({ pts: [v(x, y, zb), v(nx, ny, zb), v(nx, ny, zf), v(x, y, zf)], normal })
  })
  return faces
}

/** Centre of the P's straight-on outline: the sculpture tilts about this point. */
export const PIVOT = new THREE.Vector3(0, 0, 0)
