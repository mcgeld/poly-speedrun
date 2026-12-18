import { Quaternion } from 'three'

export type Rng = () => number

/** 32-bit string hash (murmur-style mixing), used to seed the PRNG. */
export function hashString(s: string): number {
  let h = 1779033703 ^ s.length
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return (h ^ (h >>> 16)) >>> 0
}

/** Mulberry32: small, fast, deterministic PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const makeRng = (key: string): Rng => mulberry32(hashString(key))

export const range = (rng: Rng, lo: number, hi: number) => lo + (hi - lo) * rng()

/** Uniformly distributed random rotation (Shoemake). */
export function randomQuaternion(rng: Rng): Quaternion {
  const u1 = rng()
  const u2 = rng()
  const u3 = rng()
  const a = Math.sqrt(1 - u1)
  const b = Math.sqrt(u1)
  return new Quaternion(
    a * Math.sin(2 * Math.PI * u2),
    a * Math.cos(2 * Math.PI * u2),
    b * Math.sin(2 * Math.PI * u3),
    b * Math.cos(2 * Math.PI * u3),
  )
}
