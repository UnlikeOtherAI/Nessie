import { AccessibilityInfo } from 'react-native'
import { useEffect, useRef, useState } from 'react'

import {
  applyNativeFocusChrome,
  blendNativeAnimatedPalette,
  nativeAnimatedPaletteKey,
  pickNativeAnimatedPalette,
  type NativeAnimatedPalette,
} from '../components/native-focus-chrome'
import { FOCUS_CHROME_DURATION_MS, easeStandard } from './chrome-transition'
import type { NativeShellPresentation } from '../components/native-shell-presentation'

/**
 * Run all native surface colours (header, tab bar, list, chat palette, and
 * backdrop) on the page's own 300ms ease curve so colour changes stay
 * synchronized across every native surface.
 *
 * When `animate` is false (e.g. while the cold-start splash still covers the
 * window), target colours snap immediately so cached or early startup palettes
 * settle before the screen becomes visible.
 */
export const useNativeFocusChrome = (
  presentation: NativeShellPresentation,
  { animate = true }: { animate?: boolean } = {},
): NativeShellPresentation => {
  const target = applyNativeFocusChrome(presentation)
  const targetPalette = pickNativeAnimatedPalette(target)
  const targetKey = nativeAnimatedPaletteKey(targetPalette)

  const [shown, setShown] = useState<NativeAnimatedPalette>(targetPalette)
  // What is on screen right now, so a toggle part-way through the previous
  // transition starts from the colour actually being shown rather than
  // jumping back to the palette it set out from.
  const shownRef = useRef<NativeAnimatedPalette>(targetPalette)
  const targetRef = useRef<NativeAnimatedPalette>(targetPalette)
  targetRef.current = targetPalette

  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(value => { if (active) setReduceMotion(value) })
      .catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => { active = false; subscription.remove() }
  }, [])
  useEffect(() => {
    const from = shownRef.current
    const to = targetRef.current
    if (nativeAnimatedPaletteKey(from) === targetKey) {
      shownRef.current = to
      return undefined
    }

    if (reduceMotion || !animate) {
      shownRef.current = to
      setShown(to)
      return undefined
    }

    let frame = 0
    const started = Date.now()
    const step = (): void => {
      const elapsed = (Date.now() - started) / FOCUS_CHROME_DURATION_MS
      const progress = Math.min(1, elapsed)
      const next = blendNativeAnimatedPalette(from, to, easeStandard(progress))
      shownRef.current = next
      setShown(next)
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [animate, targetKey, reduceMotion])

  const active = !animate ? targetPalette : shown

  return {
    ...target,
    ...active.chrome,
    background: active.background,
    chatColors: target.chatColors === undefined ? undefined : active.chatColors,
    listSurface: target.listSurface === null ? null : active.chrome.listSurface,
    listText: target.listText === null ? null : active.chrome.listText,
    listTextMuted: target.listTextMuted === null ? null : active.chrome.listTextMuted,
  }
}
