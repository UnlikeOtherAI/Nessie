import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAttentionSummary } from '../../facades/alerts/hooks'
import { isReactNativeWebView } from '../../lib/native-shell'
import {
  RecentChannelsMenu,
  useRecordRecentChannelVisits,
} from './topbar-navigation'
import { usePhoneNavigation } from './PhoneNavigationProvider'
import { useTransientMenu } from './TransientMenuContext'

// `alerts` opens /alerts. The web answers it before any native build sends it,
// and `unreadAlerts` rides on the toolbar state for that build's badge, so a
// native bell needs no admin release (docs/navigation/native-shell.md §10).
type NativeToolbarAction = 'alerts' | 'back' | 'forward' | 'history' | 'help'

type RnWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieToolbarAction?: (action: NativeToolbarAction) => void
}

const postToolbarState = (
  canBack: boolean,
  canForward: boolean,
  recentOpen: boolean,
  unreadAlerts: number,
) => {
  if (!isReactNativeWebView()) return
  const rnWindow = window as RnWindow
  rnWindow.ReactNativeWebView?.postMessage(
    JSON.stringify({
      type: 'nessie:toolbar-state',
      canBack,
      canForward,
      recentOpen,
      unreadAlerts,
    }),
  )
}

export const NativeIPadToolbarBridge = () => {
  const navigate = useNavigate()
  const menuRef = useRef<HTMLDivElement>(null)
  // The same ledger-backed history controls as the desktop top bar.
  const history = usePhoneNavigation()?.history
  const canBack = history?.canBack ?? false
  const canForward = history?.canForward ?? false
  const goBack = useCallback(() => history?.goBack(), [history])
  const goForward = useCallback(() => history?.goForward(), [history])
  const { close, isOpen: recentOpen, toggle } = useTransientMenu()
  const unreadAlerts = useAttentionSummary().data?.unreadCount ?? 0

  useRecordRecentChannelVisits()

  useEffect(() => {
    if (!recentOpen) return undefined
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
    }
  }, [close, recentOpen])

  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const target = window as RnWindow
    target.__nessieToolbarAction = (action: NativeToolbarAction) => {
      if (action === 'back') {
        goBack()
      } else if (action === 'forward') {
        goForward()
      } else if (action === 'history') {
        toggle()
      } else if (action === 'help') {
        close()
        navigate('/feedback')
      } else if (action === 'alerts') {
        close()
        navigate('/alerts')
      }
    }
    return () => {
      delete target.__nessieToolbarAction
    }
  }, [close, goBack, goForward, navigate, toggle])

  useEffect(() => {
    postToolbarState(canBack, canForward, recentOpen, unreadAlerts)
  }, [canBack, canForward, recentOpen, unreadAlerts])

  return recentOpen ? (
    <div className="fixed right-3 top-3 z-[70]" ref={menuRef}>
      <RecentChannelsMenu
        className="admin-topbar-menu"
        onSelect={close}
        style={{ left: 'auto', minWidth: 240, position: 'static' }}
      />
    </div>
  ) : null
}
