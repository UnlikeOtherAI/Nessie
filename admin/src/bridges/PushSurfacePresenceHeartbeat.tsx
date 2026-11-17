import { useSelfPresence } from '../providers/PresenceProvider'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  getLatestPushSurfaceReport,
  pushSurfaceHeartbeatKey as heartbeatKey,
  parsePushSurfaceReport,
  PUSH_SURFACE_CHANGE_EVENT,
  resolvePushSurface,
  resolveReportedPushSurface,
  type PushSurfaceReport,
} from '../lib/push-surface'
import { getBaseUrl } from '../lib/api-client'
import { NATIVE_APP_FOREGROUND_EVENT } from '../lib/native-app-foreground'
import { useAuthSession } from '../providers/AuthSessionProvider'

const HEARTBEAT_MS = 25_000
const CLIENT_ID_KEY = 'nessie.push-surface-client-id'

type NativeAppForegroundWindow = Window & {
  __nessieNativeAppForeground?: boolean
  __nessiePushSurfaceClientId?: string
  ReactNativeWebView?: { postMessage: (message: string) => void }
}

const createClientId = (): string => {
  if (typeof window.crypto?.randomUUID === 'function') {
    return window.crypto.randomUUID()
  }

  const bytes = new Uint8Array(16)
  if (typeof window.crypto?.getRandomValues === 'function') {
    window.crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const isForeground = (): boolean => {
  const nativeWindow = window as NativeAppForegroundWindow
  if (document.visibilityState !== 'visible' || nativeWindow.__nessieNativeAppForeground === false) {
    return false
  }
  // Native shells report foreground through AppState. A browser must also own
  // window focus: a visible but inactive tab cannot suppress every device's
  // notification for up to the heartbeat window.
  return Boolean(nativeWindow.ReactNativeWebView) || document.hasFocus()
}

const getClientId = (): string => {
  const nativeClientId = (window as NativeAppForegroundWindow).__nessiePushSurfaceClientId
  if (nativeClientId) return nativeClientId
  const stored = window.sessionStorage.getItem(CLIENT_ID_KEY)
  if (stored) return stored
  const clientId = createClientId()
  window.sessionStorage.setItem(CLIENT_ID_KEY, clientId)
  return clientId
}

/**
 * Keeps the server-side delivery worker aware of this foreground browser or
 * native WebView's current push target. It owns no UI or global state.
 */
export const PushSurfacePresenceHeartbeat = () => {
  const { me, token } = useAuthSession()
  const presence = useSelfPresence()
  const active = presence?.state === 'online'
  const activeRef = useRef(active)
  activeRef.current = active
  const location = useLocation()
  const [foreground, setForeground] = useState(isForeground)
  const clientId = useMemo(getClientId, [])
  // A client-side logical clock is included in every request. It makes the
  // background null signal win even if an earlier foreground request finishes
  // its server-side entitlement check later.
  const heartbeatSequence = useRef(Date.now() * 1_000)
  // Only `?tab=` can change which surface a path is, so any other query change
  // (a filter, an open ticket) keeps the surface and sends no extra heartbeat.
  const tab = new URLSearchParams(location.search).get('tab')
  const surface = useMemo(
    () => resolvePushSurface(location.pathname, tab),
    [location.pathname, tab],
  )
  const route = useMemo(
    () => ({ pathname: location.pathname, search: location.search }),
    [location.pathname, location.search],
  )
  const [reportedSurface, setReportedSurface] = useState<PushSurfaceReport | null>(
    getLatestPushSurfaceReport,
  )
  const reportedSurfaceForRoute = resolveReportedPushSurface(reportedSurface, route)
  const effectiveSurface = reportedSurfaceForRoute === undefined
    ? surface
    : reportedSurfaceForRoute

  // What the server last heard, as (surface, token). The interval re-sends it;
  // any other render that would say the same thing again says nothing.
  const lastSent = useRef<string | null>(null)

  const heartbeat = useCallback((nextSurface: ReturnType<typeof resolvePushSurface>) => {
    if (!token) return Promise.resolve()
    lastSent.current = `${heartbeatKey(nextSurface, token)}:${activeRef.current}`
    heartbeatSequence.current = Math.max(
      heartbeatSequence.current + 1,
      Date.now() * 1_000,
    )
    // Raw fetch: `keepalive` is the point — the background signal is sent from
    // `pagehide`, which the api client cannot carry (it has no `keepalive`), so
    // a closing page's request would be cancelled with the document.
    const body = {
      active: activeRef.current, clientId, sequence: heartbeatSequence.current.toString(), surface: nextSurface,
    }
    const options: RequestInit = {
      body: JSON.stringify(body),
      credentials: 'include',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      keepalive: true,
      method: 'POST',
    }
    return fetch(`${getBaseUrl()}/api/shell/heartbeat`, options).then(async response => {
      // The previous server can still serve this bundle during a rolling deploy.
      if (response.status !== 404) return
      await Promise.all([
        fetch(`${getBaseUrl()}/api/push-surfaces/heartbeat`, options),
        fetch(`${getBaseUrl()}/api/presence/heartbeat`, { ...options, body: JSON.stringify({ active: body.active }) }),
      ])
    }).catch(() => undefined)
  }, [clientId, token])

  useEffect(() => {
    // The report only updates state: when it changes this route's effective
    // surface, the reporting effect below sends it, once.
    const reportSelectedSurface = (event: Event) => {
      const report = parsePushSurfaceReport((event as CustomEvent<unknown>).detail)
      if (report) setReportedSurface(report)
    }
    window.addEventListener(PUSH_SURFACE_CHANGE_EVENT, reportSelectedSurface)
    return () => window.removeEventListener(PUSH_SURFACE_CHANGE_EVENT, reportSelectedSurface)
  }, [])

  useEffect(() => {
    const refreshVisibility = () => {
      const nextForeground = isForeground()
      // This must be a network call from the lifecycle event itself. Deferring
      // it to the render triggered by setForeground is too late once Safari or
      // a native WebView begins suspending this page.
      if (!nextForeground) void heartbeat(null)
      setForeground(nextForeground)
    }
    const clearForPageHide = () => {
      // Browsers are allowed to retain `visibilityState === 'visible'` while
      // dispatching pagehide. A closing page cannot suppress a push, regardless
      // of that transient state, so this signal is deliberately unconditional.
      void heartbeat(null)
      setForeground(false)
    }
    document.addEventListener('visibilitychange', refreshVisibility)
    window.addEventListener('blur', refreshVisibility)
    window.addEventListener('focus', refreshVisibility)
    window.addEventListener(NATIVE_APP_FOREGROUND_EVENT, refreshVisibility)
    window.addEventListener('pagehide', clearForPageHide)
    return () => {
      document.removeEventListener('visibilitychange', refreshVisibility)
      window.removeEventListener('blur', refreshVisibility)
      window.removeEventListener('focus', refreshVisibility)
      window.removeEventListener(NATIVE_APP_FOREGROUND_EVENT, refreshVisibility)
      window.removeEventListener('pagehide', clearForPageHide)
    }
  }, [heartbeat])

  // Keyed by the signed-in person, not the `me` object: every refetch of the
  // session hands back a new object, and each used to send another heartbeat.
  // A re-run that would repeat what the server last heard (an equal surface
  // reported again, a lifecycle event that already sent the background signal)
  // sends nothing; only the interval repeats a report.
  const userId = me?.user.id ?? null
  useEffect(() => {
    if (!userId || !token) {
      lastSent.current = null
      return undefined
    }
    const nextSurface = foreground ? effectiveSurface : null
    if (lastSent.current !== `${heartbeatKey(nextSurface, token)}:${activeRef.current}`) void heartbeat(nextSurface)
    const interval = foreground ? window.setInterval(() => {
      if (isForeground()) void heartbeat(nextSurface)
    }, HEARTBEAT_MS) : undefined
    return () => window.clearInterval(interval)
  }, [active, effectiveSurface, foreground, heartbeat, token, userId])

  return null
}
