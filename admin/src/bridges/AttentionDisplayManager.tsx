import { useEffect } from 'react'

import { useAttentionSummary } from '../facades/alerts/hooks'
import { useChannels } from '../facades/channels/hooks'
import { countUnreadChannelMessages } from '../facades/channels/unread-count'
import { setDesktopBadgeCount } from '../facades/notifications/desktop-native-notification'
import { isDesktopApp } from '../lib/desktop'
import { isReactNativeWebView } from '../lib/native-shell'
import type { SurfaceSection } from '../navigation/page-types'
import { useFocusMode } from '../providers/FocusModeProvider'

type NativeShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void }
}

type BadgingNavigator = Navigator & {
  clearAppBadge?: () => Promise<void>
  setAppBadge?: (count?: number) => Promise<void>
}

// Badges are keyed by the surface registry's section names, the same
// vocabulary `nessie:screen` posts (docs/navigation/overview.md §9/§10), so the shell
// reads one section language rather than a per-message one. A section the
// admin does not count is simply absent, and the shell reads it as 0.
export const attentionBadgeCounts = (
  channels: { unreadCount?: number }[],
  attention: { assignedWork: { total: number }; knowledge: { total: number } } | undefined,
): { badges: Partial<Record<SurfaceSection, number>>; total: number } => {
  const channelCount = countUnreadChannelMessages(channels)
  const assignedWork = attention?.assignedWork.total ?? 0
  const knowledge = attention?.knowledge.total ?? 0
  return {
    badges: { channels: channelCount, knowledge, projects: assignedWork },
    total: channelCount + assignedWork + knowledge,
  }
}

type Read<T> = { data: T | undefined; isPending: boolean }

/**
 * What the badges say now. Null while a page that has just started still reads its own counts: nothing is
 * said then, so the badges a reload finds on the app's tabs and icon stay instead of going out and back.
 * A page that has spoken reads again for another team, whose counts the last ones are not.
 */
export const attentionDisplay = (
  focusModeEnabled: boolean,
  channels: Read<Parameters<typeof attentionBadgeCounts>[0]>,
  attention: Read<Exclude<Parameters<typeof attentionBadgeCounts>[1], undefined>>,
  spoken: boolean,
): ReturnType<typeof attentionBadgeCounts> | null => {
  if (focusModeEnabled) return { badges: { channels: 0, knowledge: 0, projects: 0 }, total: 0 }
  if (!spoken && (channels.isPending || attention.isPending)) return null
  return attentionBadgeCounts(channels.data ?? [], attention.data)
}

/** This document has said what its badges are. */
let spoken = false

const setBrowserBadgeCount = (total: number): void => {
  if (typeof navigator === 'undefined') return
  const browser = navigator as BadgingNavigator
  if (total > 0 && typeof browser.setAppBadge === 'function') {
    void browser.setAppBadge(total).catch(() => undefined)
  } else if (total === 0 && typeof browser.clearAppBadge === 'function') {
    void browser.clearAppBadge().catch(() => undefined)
  }
}

// Projects and Knowledge do not own another unread store. This presenter
// combines the existing channel records with the server-owned alert summary and
// projects the result into the native shell's tab/icon badges.
export const AttentionDisplayManager = () => {
  const { focusModeEnabled } = useFocusMode()
  const { data: channels, isPending: channelsPending } = useChannels()
  const { data: attention, isPending: attentionPending } = useAttentionSummary()

  useEffect(() => {
    const counts = attentionDisplay(
      focusModeEnabled,
      { data: channels, isPending: channelsPending },
      { data: attention, isPending: attentionPending },
      spoken,
    )
    if (!counts) return
    spoken = true
    if (isReactNativeWebView()) {
      ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(JSON.stringify({
        badges: counts.badges,
        type: 'nessie:attention',
      }))
      return
    }
    if (isDesktopApp()) setDesktopBadgeCount(counts.total)
    else setBrowserBadgeCount(counts.total)
  }, [attention, attentionPending, channels, channelsPending, focusModeEnabled])

  return null
}
