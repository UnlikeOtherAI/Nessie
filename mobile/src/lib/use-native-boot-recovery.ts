import { useCallback, useEffect, useReducer, useRef, useState, type MutableRefObject } from 'react'
import { AppState } from 'react-native'
import { reportMobileFault } from './error-reporting'
import { reduceNativeLoadState, type NativeLoadState } from './native-load-recovery'

// If the admin never reports itself mounted (it posts a `nessie:route` message on
// boot) within this window after a load finishes, the WebView is blank/white —
// reload it with a cache-bust. WKWebView can serve a stale cached index.html (e.g.
// one referencing a JS bundle that 404s after a deploy), which boots to white; a
// changed URL forces a fresh fetch. Capped so a genuinely broken page can't loop.
const BOOT_TIMEOUT_MS = 9000
const MAX_BOOT_RETRIES = 4

export type NativeBootRecovery = {
  loadState: NativeLoadState
  initialLoadPending: boolean
  entryReady: boolean
  noteEntryReady: () => void
  noteLoadFailure: () => void
  noteDocumentPreparing: () => void
  // Reload after a blank/failed load, capped so a persistently broken page
  // doesn't loop forever.
  recoverBlankWebView: () => void
  // Force a fresh instance (Android render-process death makes the current
  // one unusable). Uncapped: this is not the blank-load watchdog.
  remountWebView: () => void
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
  const [loadState, dispatchLoad] = useReducer(reduceNativeLoadState, 'loading')
  const [initialLoadPending, setInitialLoadPending] = useState(true)
  const [entryReady, setEntryReady] = useState(false)
  const loadFailed = useRef(false)
  const adminBooted = useRef(false)
  const bootRetries = useRef(0)
  const bootTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearBootTimer = useCallback((): void => {
    if (bootTimer.current) {
      clearTimeout(bootTimer.current)
      bootTimer.current = null
    }
  }, [])

  const loadFreshWebView = useCallback((): void => {
    clearBootTimer()
    setEntryReady(false)
    setReloadNonce((nonce) => nonce + 1)
  }, [clearBootTimer])

  const recoverBlankWebView = useCallback((): void => {
    if (adminBooted.current || loadFailed.current) return
    if (bootRetries.current >= MAX_BOOT_RETRIES) {
      reportMobileFault('webview_boot_exhausted')
      loadFailed.current = true
      setInitialLoadPending(false)
      dispatchLoad('fail')
      return
    }
    bootRetries.current += 1
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [currentPathRef, loadFreshWebView])

  const noteLoadFailure = useCallback((): void => {
    loadFailed.current = true
    adminBooted.current = false
    clearBootTimer()
    setInitialLoadPending(false)
    dispatchLoad('fail')
  }, [clearBootTimer])

  const noteDocumentPreparing = useCallback((): void => {
    if (loadFailed.current) return
    clearBootTimer()
    // A first accepted-release download uses the controller's four-minute
    // operation bound; the ordinary blank-document watchdog begins afterwards.
    bootTimer.current = setTimeout(noteLoadFailure, 270000)
  }, [clearBootTimer, noteLoadFailure])

  const noteEntryReady = useCallback((): void => {
    if (!loadFailed.current) setEntryReady(true)
  }, [])

  const markBooted = useCallback((): void => {
    if (loadFailed.current) return
    adminBooted.current = true
    setEntryReady(true)
    setInitialLoadPending(false)
    dispatchLoad('boot')
    bootRetries.current = 0
    clearBootTimer()
  }, [clearBootTimer])

  const noteLoadStart = useCallback((): void => {
    clearBootTimer()
    loadFailed.current = false
    adminBooted.current = false
    dispatchLoad('start')
    // A request can hang without an end/error callback. Bound the waiting UI.
    bootTimer.current = setTimeout(noteLoadFailure, 30000)
  }, [clearBootTimer, noteLoadFailure])

  const noteLoadEnd = useCallback((): void => {
    // Page finished loading; give the admin a window to report itself mounted
    // before assuming the WebView is blank/white.
    clearBootTimer()
    if (!adminBooted.current && !loadFailed.current) {
      bootTimer.current = setTimeout(recoverBlankWebView, BOOT_TIMEOUT_MS)
    }
  }, [clearBootTimer, recoverBlankWebView])

  const fullRefreshWebView = useCallback((): void => {
    dispatchLoad('retry')
    loadFailed.current = false
    adminBooted.current = false
    bootRetries.current = 0
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [currentPathRef, loadFreshWebView])

  // Returning from network settings retries only a failed document, never a
  // working page or an in-flight retry. No draft/message mutations are replayed.
  useEffect(() => {
    if (loadState !== 'unavailable') return undefined
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') fullRefreshWebView()
    })
    return () => subscription.remove()
  }, [fullRefreshWebView, loadState])

  useEffect(() => () => {
    if (bootTimer.current) clearTimeout(bootTimer.current)
  }, [])

  const remountWebView = useCallback((): void => {
    setEntryReady(false)
    setWebviewKey((key) => key + 1)
  }, [])

  return {
    loadState,
    initialLoadPending,
    entryReady,
    noteEntryReady,
    noteLoadFailure,
    noteDocumentPreparing,
    recoverBlankWebView,
    remountWebView,
    markBooted,
    noteLoadEnd,
    noteLoadStart,
    fullRefreshWebView,
    webviewKey,
    reloadNonce,
    reloadPath,
  }
}
