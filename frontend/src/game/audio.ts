/** Small Web Audio sound kit: everything is synthesised, no files. */
export class Sfx {
  private ctx: AudioContext | null = null

  /** Must be called from a user gesture (pointerdown) before sounds can play. */
  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext()
      } catch {
        return
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }

  private tone(freq: number, amp: number, dur: number, at: number, type: OscillatorType = 'sine') {
    const c = this.ctx!
    const osc = c.createOscillator()
    const g = c.createGain()
    osc.type = type
    osc.frequency.value = freq
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(amp, at + 0.004)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    osc.connect(g).connect(c.destination)
    osc.start(at)
    osc.stop(at + dur + 0.05)
  }

  private click(at: number, freq: number, amp: number) {
    const c = this.ctx!
    const len = Math.floor(c.sampleRate * 0.03)
    const buf = c.createBuffer(1, len, c.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3
    const src = c.createBufferSource()
    src.buffer = buf
    const bp = c.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = freq
    bp.Q.value = 2
    const g = c.createGain()
    g.gain.value = amp
    src.connect(bp).connect(g).connect(c.destination)
    src.start(at)
  }

  /** Percussive bell-like chime for a solved shape. */
  chime(pitch = 1) {
    if (!this.ctx) return
    const t = this.ctx.currentTime + 0.01
    const f = 660 * pitch
    this.click(t, 3200, 0.35)
    this.tone(f, 0.22, 1.3, t)
    this.tone(f * 1.5, 0.1, 0.9, t)
    this.tone(f * 2, 0.08, 0.7, t)
    this.tone(f * 3.01, 0.05, 0.45, t)
    this.tone(f * 4.2, 0.03, 0.3, t)
  }

  /** Soft rising shimmer when the player first gets close to the target. */
  warm(pitch = 1) {
    if (!this.ctx) return
    const c = this.ctx
    const t = c.currentTime + 0.01
    for (const [ratio, amp, delay] of [
      [1.5, 0.045, 0],
      [2, 0.035, 0.07],
    ] as const) {
      const osc = c.createOscillator()
      const g = c.createGain()
      const f = 660 * pitch * ratio
      osc.type = 'sine'
      osc.frequency.setValueAtTime(f * 0.97, t + delay)
      osc.frequency.exponentialRampToValueAtTime(f, t + delay + 0.12)
      g.gain.setValueAtTime(0, t + delay)
      g.gain.linearRampToValueAtTime(amp, t + delay + 0.03)
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.45)
      osc.connect(g).connect(c.destination)
      osc.start(t + delay)
      osc.stop(t + delay + 0.5)
    }
  }

  /** Soft woodblock tick when a new shape appears. */
  tick() {
    if (!this.ctx) return
    const t = this.ctx.currentTime + 0.01
    this.click(t, 1800, 0.25)
    this.tone(880, 0.08, 0.12, t, 'triangle')
  }

  /** Rising three-note flourish at the end of the run. */
  finish() {
    if (!this.ctx) return
    ;[1, 1.25, 1.5].forEach((p, i) => setTimeout(() => this.chime(p), i * 110))
  }

  dispose() {
    void this.ctx?.close()
    this.ctx = null
  }
}
