import type { KeyboardMetrics } from 'react-native'

/**
 * How much of the window's floor a docked keyboard covers, in points.
 *
 * iOS does not shorten a window for its keyboard, so what React Native draws
 * there ends at the keyboard's top edge by this much, the way Android's
 * `adjustResize` does it.
 *
 * A floating or undocked keyboard takes nothing. On its first appearance iPadOS
 * can report its actual on-screen rectangle, not a top edge below the window.
 * Using screenY alone then cuts everything off at the floating keyboard's top.
 * React Native converts these coordinates into the app window before emitting
 * them (RCTKeyboardObserver), including in Split View and Stage Manager.
 */
export const keyboardOverlapHeight = (
  window: { width: number; height: number },
  keyboard: KeyboardMetrics,
): number => {
  const { width, height } = window
  const { screenX, screenY, width: keyboardWidth, height: keyboardHeight } = keyboard
  if (![width, height, screenX, screenY, keyboardWidth, keyboardHeight].every(Number.isFinite)) return 0
  if (width <= 0 || height <= 0 || keyboardWidth <= 0 || keyboardHeight <= 0) return 0

  // The window measurements and converted keyboard bounds can differ by a
  // fractional point. Only a rectangle spanning the full floor owns an inset.
  const tolerance = 1
  const coversFloor = screenX <= tolerance
    && screenX + keyboardWidth >= width - tolerance
    && screenY + keyboardHeight >= height - tolerance
  if (!coversFloor) return 0
  return Math.max(0, Math.round(height - Math.max(0, screenY)))
}
