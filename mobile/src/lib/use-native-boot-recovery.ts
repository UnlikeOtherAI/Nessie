import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { WebViewErrorEvent, WebViewHttpErrorEvent } from 'react-native-webview/lib/WebViewTypes'
import { reportMobileFault } from './error-reporting'

// If the admin never reports itself mounted (it posts a `nessie:route` message on
// boot) within this window after a load finishes, the WebView is blank/white —
// reload it with a cache-bust. WKWebView can serve a stale cached index.html (e.g.
// one referencing a JS bundle that 404s after a deploy), which boots to white; a
// changed URL forces a fresh fetch. Capped so a genuinely broken page can't loop.
const BOOT_TIMEOUT_MS = 9000
const MAX_BOOT_RETRIES = 4
const RENDERER_RETRY_WINDOW_MS = 60_000
const MAX_RENDERER_RETRIES = 2

export type NativeBootRecovery = {
  onError: (event: WebViewErrorEvent) => void
  onHttpError: (event: WebViewHttpErrorEvent) => void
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
  const adminBooted = useRef(false)
  const bootRetries = useRef(0)
  const expectedLoadFailure = useRef(false)
  const recoveredBootKey = useRef<number | null>(null)
  const rendererRecovery = useRef({ windowStart: 0, attempts: 0, key: -1 })
  const [recoveryExhausted, setRecoveryExhausted] = useState(false)
  const bootTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearBootTimer = useCallback((): void => {
    if (bootTimer.current) {
      clearTimeout(bootTimer.current)
      bootTimer.current = null
    }
  }, [])

  const loadFreshWebView = useCallback((): void => {
    clearBootTimer()
    setReloadNonce((nonce) => nonce + 1)
  }, [clearBootTimer])

  const recoverBlankWebView = useCallback((): void => {
    if (adminBooted.current || (recoveredBootKey.current ?? -1) >= webviewKey) return
    recoveredBootKey.current = webviewKey
    if (bootRetries.current >= MAX_BOOT_RETRIES) {
      clearBootTimer()
      if (!expectedLoadFailure.current) reportMobileFault('webview_boot_exhausted')
      setRecoveryExhausted(true)
      return
    }
    bootRetries.current += 1
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [clearBootTimer, loadFreshWebView, webviewKey])

  const onError = useCallback(({ nativeEvent }: WebViewErrorEvent): void => {
    const { code, domain, description } = nativeEvent
    if (domain === 'NSURLErrorDomain' && code === -999) return
    expectedLoadFailure.current = (domain === 'NSURLErrorDomain' && (code === -1009 || code === -1005))
      || /^net::ERR_(?:INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE)$/.test(description)
    recoverBlankWebView()
  }, [recoverBlankWebView])

  const onHttpError = useCallback(({ nativeEvent }: WebViewHttpErrorEvent): void => {
    const { statusCode } = nativeEvent
    if (statusCode >= 400 && statusCode < 500) {
      expectedLoadFailure.current = true
      clearBootTimer()
      return
    }
    if (statusCode < 500 || statusCode >= 600) return
    reportMobileFault('webview_http_failed', undefined, statusCode)
    recoverBlankWebView()
  }, [clearBootTimer, recoverBlankWebView])

  const markBooted = useCallback((): void => {
    adminBooted.current = true
    bootRetries.current = 0
    clearBootTimer()
  }, [clearBootTimer])

  const noteLoadStart = useCallback((): void => {
    expectedLoadFailure.current = false
    adminBooted.current = false
  }, [])

  const noteLoadEnd = useCallback((): void => {
    // Page finished loading; give the admin a window to report itself mounted
    // before assuming the WebView is blank/white.
    clearBootTimer()
    if (!adminBooted.current && !expectedLoadFailure.current) {
      bootTimer.current = setTimeout(recoverBlankWebView, BOOT_TIMEOUT_MS)
    }
  }, [clearBootTimer, recoverBlankWebView])

  const fullRefreshWebView = useCallback((): void => {
    adminBooted.current = false
    bootRetries.current = 0
    rendererRecovery.current = { windowStart: 0, attempts: 0, key: -1 }
    setRecoveryExhausted(false)
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [currentPathRef, loadFreshWebView])

  useEffect(() => () => {
    if (bootTimer.current) clearTimeout(bootTimer.current)
  }, [])

  const recoverRenderer = useCallback((reason: 'crash' | 'killed' | 'terminated'): void => {
    const recovery = rendererRecovery.current
    if (recovery.key >= webviewKey) return
    recovery.key = webviewKey
    const now = Date.now()
    if (now - recovery.windowStart >= RENDERER_RETRY_WINDOW_MS) {
      recovery.windowStart = now
      recovery.attempts = 0
    }
    reportMobileFault(reason === 'crash' ? 'webview_renderer_crash' : reason === 'killed'
      ? 'webview_renderer_killed' : 'webview_content_terminated')
    clearBootTimer()
    if (recovery.attempts >= MAX_RENDERER_RETRIES) {
      setRecoveryExhausted(true)
      return
    }
    recovery.attempts += 1
    adminBooted.current = false
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [clearBootTimer, currentPathRef, loadFreshWebView, webviewKey])

  return {
    onError,
    onHttpError,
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
