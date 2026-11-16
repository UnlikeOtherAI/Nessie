import { useEffect } from 'react'

import { useSectionAttention } from '../facades/alerts/section-attention'
import { setDesktopBadgeCount } from '../facades/notifications/desktop-native-notification'
import { isDesktopApp } from '../lib/desktop'
import { isReactNativeWebView } from '../lib/native-shell'

type NativeShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void }
}

type BadgingNavigator = Navigator & {
  clearAppBadge?: () => Promise<void>
  setAppBadge?: (count?: number) => Promise<void>
}

const setBrowserBadgeCount = (total: number): void => {
  if (typeof navigator === 'undefined') return
  const browser = navigator as BadgingNavigator
  if (total > 0 && typeof browser.setAppBadge === 'function') {
    void browser.setAppBadge(total).catch(() => undefined)
  } else if (total === 0 && typeof browser.clearAppBadge === 'function') {
    void browser.clearAppBadge().catch(() => undefined)
  }
}

// Projects the section counts the rail draws (`useSectionAttention`) into the
// native shell's tab badges and the app icon's total, so the number outside
// the window is the sum of the ones inside it.
export const AttentionDisplayManager = () => {
  const counts = useSectionAttention()

  useEffect(() => {
    if (isReactNativeWebView()) {
      ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(JSON.stringify({
        badges: counts.badges,
        type: 'nessie:attention',
      }))
      return
    }
    if (isDesktopApp()) setDesktopBadgeCount(counts.total)
    else setBrowserBadgeCount(counts.total)
  }, [counts])

  return null
}
