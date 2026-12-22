import { useCallback, useEffect, useReducer, useRef, useState, type MutableRefObject } from 'react'
import { AppState } from 'react-native'
import { reportMobileFault } from './error-reporting'
import {
  documentAfterSignal, nativeRetryDelay, reduceNativeLoadState, type NativeDocument, type NativeLoadState,
} from './native-load-recovery'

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
  /** Counts failures, so that one after a timeout is answered like any other. */
  const [failures, countFailure] = useReducer((count: number) => count + 1, 0)
  const [initialLoadPending, setInitialLoadPending] = useState(true)
  const [entryReady, setEntryReady] = useState(false)
  const document = useRef<NativeDocument>('loading')
  const bootRetries = useRef(0)
  /** How often the app has asked again by itself since the page last ran. */
  const unattendedRetries = useRef(0)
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
    document.current = 'replaced'
    setReloadNonce((nonce) => nonce + 1)
  }, [clearBootTimer])

  const noteTimeout = useCallback((): void => {
    if (document.current !== 'loading') return
    document.current = documentAfterSignal(document.current, 'timeout')
    clearBootTimer()
    setInitialLoadPending(false)
    dispatchLoad('fail')
  }, [clearBootTimer])

  const recoverBlankWebView = useCallback((): void => {
    if (document.current !== 'loading') return
    if (bootRetries.current >= MAX_BOOT_RETRIES) {
      reportMobileFault('webview_boot_exhausted')
      noteTimeout()
      return
    }
    bootRetries.current += 1
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [currentPathRef, loadFreshWebView, noteTimeout])

  const noteLoadFailure = useCallback((): void => {
    document.current = documentAfterSignal(document.current, 'error')
    clearBootTimer()
    setInitialLoadPending(false)
    dispatchLoad('fail')
    countFailure()
  }, [clearBootTimer])

  const noteDocumentPreparing = useCallback((): void => {
    if (document.current !== 'loading' && document.current !== 'replaced') return
    clearBootTimer()
    // A first accepted-release download uses the controller's four-minute
    // operation bound; the ordinary blank-document watchdog begins afterwards.
    bootTimer.current = setTimeout(noteLoadFailure, 270000)
  }, [clearBootTimer, noteLoadFailure])

  const noteEntryReady = useCallback((): void => {
    if (document.current === 'loading') setEntryReady(true)
  }, [])

  const markBooted = useCallback((): void => {
    document.current = documentAfterSignal(document.current, 'route')
    if (document.current !== 'booted') return
    setEntryReady(true)
    setInitialLoadPending(false)
    dispatchLoad('boot')
    bootRetries.current = 0
    unattendedRetries.current = 0
    clearBootTimer()
  }, [clearBootTimer])

  const noteLoadStart = useCallback((): void => {
    clearBootTimer()
    document.current = 'loading'
    dispatchLoad('start')
    // A request can hang without an end/error callback. Bound the waiting UI.
    bootTimer.current = setTimeout(noteTimeout, 30000)
  }, [clearBootTimer, noteTimeout])

  const noteLoadEnd = useCallback((): void => {
    // Page finished loading; give the admin a window to report itself mounted
    // before assuming the WebView is blank/white.
    clearBootTimer()
    if (document.current === 'loading') {
      bootTimer.current = setTimeout(recoverBlankWebView, BOOT_TIMEOUT_MS)
    } else if (document.current === 'timed-out') {
      // It arrived after all. Blank now, it has failed, and the next attempt is not a slow page's.
      bootTimer.current = setTimeout(noteLoadFailure, BOOT_TIMEOUT_MS)
    }
  }, [clearBootTimer, noteLoadFailure, recoverBlankWebView])

  const fullRefreshWebView = useCallback((): void => {
    dispatchLoad('retry')
    bootRetries.current = 0
    setReloadPath(currentPathRef.current)
    loadFreshWebView()
    setWebviewKey((key) => key + 1)
  }, [currentPathRef, loadFreshWebView])

  // Nobody has to press Retry: the page comes back by itself once it can be reached.
  useEffect(() => {
    if (loadState !== 'unavailable') return undefined
    const timer = setTimeout(() => {
      unattendedRetries.current += 1
      fullRefreshWebView()
    }, nativeRetryDelay(document.current, unattendedRetries.current))
    return () => clearTimeout(timer)
  }, [failures, fullRefreshWebView, loadState])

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
    clearBootTimer()
    document.current = 'replaced'
    setEntryReady(false)
    setWebviewKey((key) => key + 1)
  }, [clearBootTimer])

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
