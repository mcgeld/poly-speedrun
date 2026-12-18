/**
 * Lightweight haptic feedback.
 *
 * - Android / Chromium: the Vibration API.
 * - iOS Safari (18+): no Vibration API, but toggling a native `<input type="checkbox" switch>`
 *   plays the system Taptic "tick". Clicking its label does that, and WebKit only allows it
 *   while handling a user gesture, so call triggerHaptic synchronously from a pointer handler.
 * - Desktop and everything else: does nothing, and never throws.
 */

export type HapticType = 'near' | 'snap' | 'finish'

const SWITCH_ID = 'poly-haptic-toggle'
let input: HTMLInputElement | null = null
let label: HTMLLabelElement | null = null

/** Mounts the hidden switch used for iOS. Safe to call more than once. */
export function mountHaptics() {
  if (label || typeof document === 'undefined' || !document.body) return
  const hidden =
    'position:fixed;left:0;top:0;opacity:0;pointer-events:none;width:0;height:0;margin:0;padding:0;overflow:hidden;'
  input = document.createElement('input')
  input.type = 'checkbox'
  input.setAttribute('switch', '')
  input.id = SWITCH_ID
  input.tabIndex = -1
  input.setAttribute('aria-hidden', 'true')
  input.style.cssText = hidden
  label = document.createElement('label')
  label.htmlFor = SWITCH_ID
  label.setAttribute('aria-hidden', 'true')
  label.style.cssText = hidden
  document.body.append(input, label)
}

function tick() {
  if (!label) mountHaptics()
  if (!label) return
  const prev = document.activeElement
  label.click()
  // Clicking a label can focus its input; don't leave keyboard focus on a hidden control.
  if (document.activeElement === input) {
    input?.blur()
    if (prev instanceof HTMLElement && prev !== document.body) prev.focus({ preventScroll: true })
  }
}

export function triggerHaptic(type: HapticType) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      // Chrome logs a console error for vibrate() before the page has had a real tap or click.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return
      navigator.vibrate(type === 'near' ? 8 : type === 'snap' ? 20 : [18, 35, 30])
      return
    }
    tick()
    // Second tap of the "finish" double-click. It runs outside the gesture, so iOS may skip
    // it; the first tap always plays.
    if (type === 'finish') setTimeout(tick, 65)
  } catch {
    /* unsupported: no haptics */
  }
}
