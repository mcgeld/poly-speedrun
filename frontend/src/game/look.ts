import * as THREE from 'three'

/**
 * The game's look in one place: palette, sculpture materials and lighting. The game scene
 * and the brand-mark renderer (brand.html) both build from these, so the logo matches 1:1.
 */

export const BG = '#F4EFE6'
export const WALL_CENTER = '#F8F4EC'
export const WALL_EDGE = '#E7DDCC'
export const SLATE = '#2C3539'
export const SLATE_WARM = '#3B362E'
export const GOLD = '#D4A24C'
export const GOLD_SOFT = '#EBCB8B'
export const AURA = '#F2D9A6'
export const RING_BASE = '#F6F1E9'
export const OUTLINE_INK = '#3A332B'
export const IVORY = '#FBF7EF'

/** Sculpture materials, by index: sandstone, cedar, cream. */
export const MATERIAL_COLORS = ['#D8B98E', '#A35D3D', '#E9DCC4'] as const

export function makeMaterials(): THREE.MeshStandardMaterial[] {
  return MATERIAL_COLORS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0 }))
}

/** Soft, warm, directional light so depth and orientation read at a glance. */
export function addLights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight('#FFF6E8', '#9C8064', 1.1))
  const key = new THREE.DirectionalLight('#FFF1DC', 2.4)
  key.position.set(-3, 5, 6)
  const fill = new THREE.DirectionalLight('#DCE6F0', 0.7)
  fill.position.set(5, -2, 4)
  const rim = new THREE.DirectionalLight('#FFE2B8', 0.6)
  rim.position.set(2, 3, -5)
  scene.add(key, fill, rim)
}

/** Rounded-box bevel radius for blocks and beams, and the wedge bevel (sculpture.ts). */
export const BOX_BEVEL = 0.05
export const WEDGE_BEVEL = 0.03
