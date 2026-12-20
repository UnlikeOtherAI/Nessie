import { isNativeShell } from './tenant-navigation'
import { reportAdminFault } from './error-reporting-client'

const BUILD_CHECK_INTERVAL_MS = 5 * 60 * 1000
const RELOAD_MARKER = 'nessie.buildFreshnessReloaded'
const STALE_CHUNK_RELOAD_MARKER = 'nessie.staleChunkReloadedAt'
const STALE_CHUNK_RELOAD_WINDOW_MS = 60 * 1000

/**
 * What each engine says when a lazily loaded screen's file is gone. A deploy
 * serves only the new build's `/admin-assets/`, so a tab still running the previous
 * build gets a 404 page back for the first screen it has not opened yet —
 * before the interval or focus check below has noticed the new build. Safari
 * showed React Router's developer error page for it.
 */
const STALE_CHUNK_MESSAGES = [
  'Importing a module script failed', // Safari
  'Failed to fetch dynamically imported module', // Chromium
  'error loading dynamically imported module', // Firefox
  'Unable to preload CSS', // Vite's stylesheet preload
  'Unable to preload locale catalog', // Static locale JSON fetch
]

export const isStaleBuildError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return STALE_CHUNK_MESSAGES.some((text) => message.includes(text))
}

let staleBuildReloadPending = false
let deferredReloadLeases = 0
let onDeferralDrained: (() => void) | null = null

/** True once a missing chunk has sent this page to the current build. */
export const isStaleBuildReloadPending = (): boolean => staleBuildReloadPending

/**
 * True when the current URL carries an OAuth callback code or incoming tenant
 * handoff/entry fragment that a proactive reload would replay or discard.
 */
export const isAuthTransitionLocation = (
  location: Pick<Location, 'search' | 'hash'> = window.location,
): boolean => {
  if (new URLSearchParams(location.search).has('code')) return true
  const hash = new URLSearchParams(location.hash.slice(1))
  return hash.has('nessie-handoff') || hash.has('nessie-entry')
}

/**
 * True while proactive build-freshness reloads must wait for an auth callback,
 * incoming handoff, or active session mutation to settle.
 */
export const isBuildFreshnessReloadDeferred = (
  location?: Pick<Location, 'search' | 'hash'>,
): boolean => {
  if (deferredReloadLeases > 0) return true
  const target = location ?? (typeof window !== 'undefined' ? window.location : undefined)
  return target ? isAuthTransitionLocation(target) : false
}

/**
 * Hold off proactive build-freshness reloads until the returned release
 * callback runs. Idempotent and ref-counted so overlapping mutations compose.
 */
export const deferBuildFreshnessReload = (): (() => void) => {
  deferredReloadLeases += 1
  let released = false
  return () => {
    if (released) return
    released = true
    deferredReloadLeases = Math.max(0, deferredReloadLeases - 1)
    if (deferredReloadLeases === 0) onDeferralDrained?.()
  }
}

export const withDeferredBuildFreshnessReload = async <T>(work: () => Promise<T>): Promise<T> => {
  const release = deferBuildFreshnessReload()
  try {
    return await work()
  } finally {
    release()
  }
}

/** The page's own session storage and reload, unless a caller supplies them. */
export type StaleBuildPage = {
  storage: () => Pick<Storage, 'getItem' | 'setItem'>
  reload: () => void
}

const browserPage: StaleBuildPage = {
  storage: () => sessionStorage,
  reload: () => window.location.reload(),
}

/**
 * Reload into the current build, at most once a minute: if the reloaded page
 * is still missing the file, the build itself is broken and another reload
 * would only loop. Returns whether it reloaded.
 */
export const reloadForStaleBuild = (now = Date.now(), page: StaleBuildPage = browserPage): boolean => {
  if (typeof window !== 'undefined' && isNativeShell()) return false
  if (staleBuildReloadPending) return true
  try {
    const storage = page.storage()
    const last = Number(storage.getItem(STALE_CHUNK_RELOAD_MARKER))
    if (Number.isFinite(last) && now - last < STALE_CHUNK_RELOAD_WINDOW_MS) return false
    storage.setItem(STALE_CHUNK_RELOAD_MARKER, String(now))
  } catch {
    // No storage means no loop guard; the error screen offers Reload instead.
    return false
  }
  staleBuildReloadPending = true
  page.reload()
  return true
}

/**
 * A background load that fails reads the same whether a deploy removed the
 * file or the connection dropped for a moment, and code is now fetched ahead
 * of a press on every screen. Only a new build is cured by a reload, so ask
 * the server which build is current first. A screen that needed the code and
 * could not render reloads through its error page instead.
 */
export const reloadIfBuildChanged = async (
  current: string,
  latest: () => Promise<string | null>,
  reload: () => boolean = reloadForStaleBuild,
): Promise<boolean> => {
  try {
    const signature = await latest()
    return signature !== null && signature !== current ? reload() : false
  } catch {
    // No answer is a connection problem, which a reload would not cure.
    return false
  }
}

export const handleStaleBuildFailure = (error: unknown): boolean => {
  if (!isStaleBuildError(error)) return false
  const reloaded = reloadForStaleBuild()
  if (!reloaded) reportAdminFault(error, 'chunk-load', { faultCode: 'chunk_reload_guard' })
  return reloaded
}

const assetSelector = 'script[src], link[rel="stylesheet"][href]'

type FreshnessWindow = Window & {
  __nessieBuildFreshnessInstalled?: boolean
}

const absolutePath = (url: string, baseUrl: string): string | null => {
  try {
    const parsed = new URL(url, baseUrl)
    return parsed.origin === window.location.origin ? `${parsed.pathname}${parsed.search}` : null
  } catch {
    return null
  }
}

const assetSignatureFromDocument = (documentRoot: Document, baseUrl: string): string => {
  const assets = Array.from(documentRoot.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
    assetSelector,
  ))
    .map((element) =>
      element instanceof HTMLScriptElement
        ? absolutePath(element.src, baseUrl)
        : absolutePath(element.href, baseUrl),
    )
    .filter((asset): asset is string => Boolean(asset))

  return [...new Set(assets)].sort().join('|')
}

const fetchLatestAssetSignature = async (): Promise<string | null> => {
  const response = await fetch(window.location.pathname, {
    cache: 'no-store',
    headers: { Accept: 'text/html' },
  })

  if (!response.ok) return null

  const html = await response.text()
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  return assetSignatureFromDocument(parsed, window.location.origin)
}

export type BuildFreshnessControllerOptions = {
  currentSignature: string
  fetchLatestSignature: () => Promise<string | null>
  isDeferred?: () => boolean
  reload: () => void
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

export const createBuildFreshnessController = ({
  currentSignature,
  fetchLatestSignature,
  isDeferred = () => isBuildFreshnessReloadDeferred(),
  reload,
  storage,
}: BuildFreshnessControllerOptions) => {
  let checking = false
  let pendingSignature: string | null = null

  const applyReload = (signature: string): boolean => {
    try {
      const store = storage()
      if (store.getItem(RELOAD_MARKER) === signature) return false
      store.setItem(RELOAD_MARKER, signature)
    } catch {
      return false
    }
    reload()
    return true
  }

  const flushDeferredReload = (): boolean => {
    if (!pendingSignature || isDeferred()) return false
    const signature = pendingSignature
    pendingSignature = null
    return applyReload(signature)
  }

  const checkForFreshBuild = async (): Promise<boolean> => {
    if (checking) return false
    checking = true

    try {
      const latestSignature = await fetchLatestSignature()
      if (!latestSignature || latestSignature === currentSignature) {
        pendingSignature = null
        try {
          storage().removeItem(RELOAD_MARKER)
        } catch {
          // Storage unavailable; nothing to clear.
        }
        return false
      }

      if (isDeferred()) {
        pendingSignature = latestSignature
        return false
      }

      pendingSignature = null
      return applyReload(latestSignature)
    } catch {
      // Network failures should never interrupt the current app session.
      return false
    } finally {
      checking = false
    }
  }

  return {
    checkForFreshBuild,
    flushDeferredReload,
    hasPendingReload: (): boolean => pendingSignature !== null,
  }
}

export const installBuildFreshnessCheck = () => {
  if (!import.meta.env.PROD || typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }
  if (isNativeShell()) return

  const freshnessWindow = window as FreshnessWindow
  if (freshnessWindow.__nessieBuildFreshnessInstalled) return

  const currentSignature = assetSignatureFromDocument(document, window.location.href)
  if (!currentSignature) return
  freshnessWindow.__nessieBuildFreshnessInstalled = true

  const controller = createBuildFreshnessController({
    currentSignature,
    fetchLatestSignature: fetchLatestAssetSignature,
    reload: () => window.location.reload(),
    storage: () => sessionStorage,
  })
  onDeferralDrained = () => {
    controller.flushDeferredReload()
  }

  // Vite's preload helper raises this for every lazy import that fails,
  // including the import itself and every load started ahead of a press. The
  // event is left uncancelled so the error still reaches the route's error
  // screen, which reloads for the screen that could not render.
  window.addEventListener('vite:preloadError', (event) => {
    const error = (event as Event & { payload?: unknown }).payload
    if (!isStaleBuildError(error)) return
    if (isBuildFreshnessReloadDeferred()) {
      void controller.checkForFreshBuild()
      return
    }
    void reloadIfBuildChanged(currentSignature, fetchLatestAssetSignature)
  })

  const checkWhenVisible = () => {
    if (document.visibilityState === 'visible') void controller.checkForFreshBuild()
  }

  window.addEventListener('focus', checkWhenVisible)
  window.addEventListener('pageshow', checkWhenVisible)
  document.addEventListener('visibilitychange', checkWhenVisible)
  // Installed once for the tab's whole lifetime (guarded above), so the
  // interval is meant to outlive any component — there is nothing to unmount
  // it against.
  window.setInterval(checkWhenVisible, BUILD_CHECK_INTERVAL_MS)
}
