import * as THREE from 'three'

/** Resolution of the high-res target mask the contour is traced from. */
const RES = 1024

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Traces the boundary of the silhouette mask: a pixel is on the stroke when the mask
// changes within a radius of it. Only the mask's boundary is found, so the edges between
// blocks inside the silhouette never show. A wider, faint ivory band sits under the ink
// core so the line reads on dark cedar as well as on pale stone and the cream wall.
const fragmentShader = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uR;
  uniform vec3 uColor;
  uniform vec3 uHalo;
  uniform float uOpacity;
  varying vec2 vUv;

  // Spread of mask values within radius r: 0 away from the boundary, 1 on it.
  float edge(float c, float r) {
    float lo = c;
    float hi = c;
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 0.39269908;
      float s = texture2D(uMask, vUv + vec2(cos(a), sin(a)) * r).r;
      lo = min(lo, s);
      hi = max(hi, s);
    }
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.78539816 + 0.39269908;
      float s = texture2D(uMask, vUv + vec2(cos(a), sin(a)) * r * 0.5).r;
      lo = min(lo, s);
      hi = max(hi, s);
    }
    return smoothstep(0.1, 0.9, hi - lo);
  }

  void main() {
    float c = texture2D(uMask, vUv).r;
    float core = edge(c, uR);
    float halo = edge(c, uR * 2.4) * 0.45;
    float a = max(core, halo);
    if (a * uOpacity < 0.004) discard;
    gl_FragColor = vec4(mix(uHalo, uColor, core / max(a, 1e-4)), a * uOpacity);
    #include <colorspace_fragment>
  }
`

/**
 * Foreground "X-ray" contour of the target silhouette, drawn over the sculpture.
 *
 * It is traced from the same mask scene and camera used for scoring and the thumbnail,
 * and drawn on a plane exactly the size of that camera's view, so under the main
 * orthographic camera it lines up 1:1 with the back-wall shadow at any aspect ratio.
 */
export class TargetOutline {
  readonly mesh: THREE.Mesh
  private rt = new THREE.WebGLRenderTarget(RES, RES, { samples: 4 })
  private material: THREE.ShaderMaterial
  private size: number
  private pxPerUnit = 100

  constructor(maskCam: THREE.OrthographicCamera, z: number) {
    this.size = maskCam.right - maskCam.left
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uMask: { value: this.rt.texture },
        uR: { value: 0.001 },
        uColor: { value: new THREE.Color() },
        uHalo: { value: new THREE.Color('#FBF7EF') },
        uOpacity: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(this.size, this.size), this.material)
    this.mesh.position.set((maskCam.left + maskCam.right) / 2, (maskCam.top + maskCam.bottom) / 2, z)
    this.mesh.renderOrder = 999
    this.mesh.frustumCulled = false
  }

  /** Re-trace the target. The caller has already posed the mask scene at the target rotation. */
  capture(renderer: THREE.WebGLRenderer, maskScene: THREE.Scene, maskCam: THREE.Camera) {
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(this.rt)
    renderer.render(maskScene, maskCam)
    renderer.setRenderTarget(prev)
  }

  /** CSS pixels per world unit under the main camera; keeps the stroke width in screen pixels. */
  setScale(pxPerUnit: number) {
    this.pxPerUnit = pxPerUnit
  }

  /** Stroke width in CSS pixels, color and opacity. */
  set(widthPx: number, color: THREE.Color, opacity: number) {
    const u = this.material.uniforms
    u.uR.value = widthPx / 2 / (this.size * this.pxPerUnit)
    ;(u.uColor.value as THREE.Color).copy(color)
    u.uOpacity.value = opacity
    this.mesh.visible = opacity > 0.004
  }

  dispose() {
    this.rt.dispose()
    this.material.dispose()
    this.mesh.geometry.dispose()
  }
}
