import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { WebViewErrorEvent, WebViewHttpErrorEvent } from 'react-native-webview/lib/WebViewTypes'
import { reportMobileFault } from './error-reporting'

// If the admin never reports itself mounted (it posts a `nessie:route` message on
// boot) within this window after a load finishes, the WebView is blank/white —
// reload it with a cache-bust. WKWebView can serve a stale cached index.html (e.g.
// one referencing a JS bundle that 404s after a deploy), which boots to white; a
// changed URL forces a fresh fetch. Capped so a genuinely broken page can't loop.
const BOOT_TIMEOUT_MS = 9000
const NAVIGATION_TIMEOUT_MS = 15000
const MAX_BOOT_RETRIES = 4
const RENDERER_RETRY_WINDOW_MS = 60_000
const MAX_RENDERER_RETRIES = 2
type AttemptPhase = 'idle' | 'loading' | 'booting' | 'ready' | 'failed' | 'consumed'

export type NativeBootRecovery = {
  onError: (event: WebViewErrorEvent) => void
  onHttpError: (event: WebViewHttpErrorEvent) => void
  acceptsWebViewEvents: () => boolean
  recoverRenderer: (reason: 'crash' | 'killed' | 'terminated') => void
  recoveryExhausted: boolean
  // The admin reported itself mounted (`nessie:route`): defuse the watchdog.
  markBooted: () => void
  // WebView load lifecycle notifications that arm the watchdog.
  noteLoadEnd: () => void
  noteLoadStart: () => void
  // Native-frame full refresh: remount the WebView with a cache-busting URL at
  // the current path instead of asking the hosted page to reload itself.
  fullRefreshWebView: () => void
  // Bumping this remounts the WebView — used to recover Android after its render
  // process is killed (the instance is unusable until recreated).
  webviewKey: number
  // Changing the loaded URL forces WKWebView to fetch a fresh index.html instead
  // of a cached (possibly stale, asset-404ing) one that boots to a blank screen.
  reloadNonce: number
  reloadPath: string | null
}

export const useNativeBootRecovery = (
  currentPathRef: MutableRefObject<string | null>,
): NativeBootRecovery => {
  const [webviewKey, setWebviewKey] = useState(0)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [reloadPath, setReloadPath] = useState<string | null>(null)
  const activeWebviewKey = useRef(0)
  const attempt = useRef<{ generation: number; phase: AttemptPhase }>({
    generation: 0, phase: 'idle',
  })
  const bootRetries = useRef(0)
  const rendererRecovery = useRef({ windowStart: 0, attempts: 0 })
  const [recoveryExhausted, setRecoveryExhausted] = useState(false)
  const bootTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearBootTimer = useCallback((): void => {
    if (bootTimer.current) {
      clearTimeout(bootTimer.current)
      bootTimer.current = null
    }
  }, [])

  const acceptsWebViewEvents = useCallback(
    () => activeWebviewKey.current === webviewKey && attempt.current.phase !== 'consumed',
    [webviewKey],
  )

  const claimRecovery = useCallback((): boolean => {
    if (!acceptsWebViewEvents()) return false
    attempt.current.phase = 'consumed'
    clearBootTimer()
    return true
  }, [acceptsWebViewEvents, clearBootTimer])

  const loadFreshWebView = useCallback((): void => {
    clearBootTimer()
    activeWebviewKey.current += 1
    attempt.current = { generation: attempt.current.generation + 1, phase: 'idle' }
    setReloadNonce((nonce) => nonce + 1)
    setWebviewKey(activeWebviewKey.current)
  }, [clearBootTimer])

  const recoverBlankWebView = useCallback((expectedFailure = false): void => {
    if (attempt.current.phase === 'ready' || attempt.current.phase === 'failed' || !claimRecovery()) return
    if (bootRetries.current >= MAX_BOOT_RETRIES) {
      if (!expectedFailure) reportMobileFault('webview_boot_exhausted')
      setRecoveryExhausted(true)
      return
    }
    bootRetries.current += 1
    loadFreshWebView()
  }, [claimRecovery, loadFreshWebView])

  const armDeadline = useCallback((phase: 'loading' | 'booting', delay: number): void => {
    clearBootTimer()
    const { generation } = attempt.current
    bootTimer.current = setTimeout(() => {
      if (attempt.current.generation === generation && attempt.current.phase === phase) recoverBlankWebView()
    }, delay)
  }, [clearBootTimer, recoverBlankWebView])

  const onError = useCallback(({ nativeEvent }: WebViewErrorEvent): void => {
    const { code, domain, description } = nativeEvent
    if (domain === 'NSURLErrorDomain' && code === -999) return
    const expectedFailure = (domain === 'NSURLErrorDomain' && (code === -1009 || code === -1005))
      || /^net::ERR_(?:INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE)$/.test(description)
    recoverBlankWebView(expectedFailure)
  }, [recoverBlankWebView])

  const onHttpError = useCallback(({ nativeEvent }: WebViewHttpErrorEvent): void => {
    if (!acceptsWebViewEvents() || attempt.current.phase === 'ready') return
    const { statusCode } = nativeEvent
    if (statusCode >= 400 && statusCode < 500) {
      attempt.current.phase = 'failed'
      clearBootTimer()
      return
    }
    if (statusCode < 500 || statusCode >= 600) return
    reportMobileFault('webview_http_failed', undefined, statusCode)
    recoverBlankWebView()
  }, [acceptsWebViewEvents, clearBootTimer, recoverBlankWebView])

  const markBooted = useCallback((): void => {
    if (!acceptsWebViewEvents()) return
    attempt.current.phase = 'ready'
    bootRetries.current = 0
    clearBootTimer()
  }, [acceptsWebViewEvents, clearBootTimer])

  const noteLoadStart = useCallback((): void => {
    if (!acceptsWebViewEvents()) return
    attempt.current = { generation: attempt.current.generation + 1, phase: 'loading' }
    armDeadline('loading', NAVIGATION_TIMEOUT_MS)
  }, [acceptsWebViewEvents, armDeadline])

  const noteLoadEnd = useCallback((): void => {
    if (!acceptsWebViewEvents() || attempt.current.phase !== 'loading') return
    attempt.current.phase = 'booting'
    armDeadline('booting', BOOT_TIMEOUT_MS)
  }, [acceptsWebViewEvents, armDeadline])

  const fullRefreshWebView = useCallback((): void => {
    bootRetries.current = 0
    rendererRecovery.current = { windowStart: 0, attempts: 0 }
    setRecoveryExhausted(false)
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
  }, [currentPathRef, loadFreshWebView])

  useEffect(() => () => {
    if (bootTimer.current) clearTimeout(bootTimer.current)
  }, [])

  const recoverRenderer = useCallback((reason: 'crash' | 'killed' | 'terminated'): void => {
    if (!claimRecovery()) return
    const recovery = rendererRecovery.current
    const now = Date.now()
    if (now - recovery.windowStart >= RENDERER_RETRY_WINDOW_MS) {
      recovery.windowStart = now
      recovery.attempts = 0
    }
    if (reason === 'crash') reportMobileFault('webview_renderer_crash')
    if (recovery.attempts >= MAX_RENDERER_RETRIES) {
      reportMobileFault('webview_renderer_exhausted')
      setRecoveryExhausted(true)
      return
    }
    recovery.attempts += 1
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
  }, [claimRecovery, currentPathRef, loadFreshWebView])

  return {
    onError,
    onHttpError,
    acceptsWebViewEvents,
    recoverRenderer,
    recoveryExhausted,
    markBooted,
    noteLoadEnd,
    noteLoadStart,
    fullRefreshWebView,
    webviewKey,
    reloadNonce,
    reloadPath,
  }
}
