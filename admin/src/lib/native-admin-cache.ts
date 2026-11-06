import { isNativeShell } from './tenant-navigation'
import { registerServiceWorker } from './web-push'

type Release = { schema: 1; version: string; manifestSha256: string }
type CacheStatus = { active: string | null; previous: string | null; dismissed: string | null }
type UpdateState = { release: Release | null; updating: boolean; failed: boolean }
const EMPTY: UpdateState = { release: null, updating: false, failed: false }
const listeners = new Set<() => void>()
let snapshot = EMPTY
let installed = false
let worker: Promise<ServiceWorker> | undefined
let currentVersion: string | null = null
let lastCheck = -Infinity
let checking: Promise<void> | undefined
const HEX = /^[a-f0-9]{64}$/
const CHECK_INTERVAL = 5 * 60 * 1000
const RECHECK_COOLDOWN = 30_000

const publish = (next: UpdateState): void => {
  snapshot = next
  listeners.forEach((listener) => listener())
}
export const nativeAdminUpdateSnapshot = (): UpdateState => snapshot
export const subscribeNativeAdminUpdate = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const hasNativeAdminCache = (): boolean => installed && worker !== undefined

const command = async <T>(action: string, release?: {
  version: string; manifestSha256?: string; fromVersion?: string | null
}): Promise<T> => {
  const target = await worker
  if (!target) throw new Error('Native admin caching is unavailable')
  return new Promise<T>((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => {
      channel.port1.close()
      reject(new Error('Native admin cache operation timed out'))
    }, action === 'seed' || action === 'accept' ? 5 * 60 * 1000 : 5_000)
    channel.port1.onmessage = (event: MessageEvent<{ ok: boolean; error?: string } & T>) => {
      window.clearTimeout(timeout)
      channel.port1.close()
      if (event.data.ok) resolve(event.data)
      else reject(new Error(event.data.error ?? 'Native admin cache operation failed'))
    }
    target.postMessage({ type: 'nessie.native-admin-cache', action, ...release }, [channel.port2])
  })
}

/** Only this tiny descriptor is downloaded on a returning launch. */
const latestRelease = async (): Promise<Release> => {
  const response = await fetch('/admin-version.json', { cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(1_000) })
  if (!response.ok || Number(response.headers.get('content-length')) > 1024) throw new Error('Admin version unavailable')
  const text = await response.text()
  if (text.length > 1024) throw new Error('Invalid admin version')
  const release = JSON.parse(text) as Partial<Release>
  if (release.schema !== 1 || typeof release.version !== 'string' || !HEX.test(release.version)
    || typeof release.manifestSha256 !== 'string' || !HEX.test(release.manifestSha256)) throw new Error('Invalid admin version')
  return release as Release
}

export const checkNativeAdminUpdate = (manual = false, reloadIfCurrent = manual): Promise<void> => {
  if (!worker || !currentVersion || snapshot.updating) return Promise.resolve()
  if (checking) return checking
  if (!manual && Date.now() - lastCheck < RECHECK_COOLDOWN) return Promise.resolve()
  lastCheck = Date.now()
  checking = (async () => {
    try {
      const [release, status] = await Promise.all([
        latestRelease(), command<CacheStatus>('status', { version: currentVersion! }),
      ])
      if (release.version !== currentVersion && (manual || status.dismissed !== release.version)) {
        publish({ release, updating: false, failed: false })
      } else if (reloadIfCurrent) window.location.reload()
    } catch {
      // Version discovery is never a rendering gate or a reason to discard an accepted bundle.
      if (reloadIfCurrent) window.location.reload()
    }
  })().finally(() => { checking = undefined })
  return checking
}

export const dismissNativeAdminUpdate = async (): Promise<void> => {
  const release = snapshot.release
  if (!release || snapshot.updating) return
  try { await command('dismiss', release); publish(EMPTY) }
  catch { publish({ ...snapshot, failed: true }) }
}

export const acceptNativeAdminUpdate = async (): Promise<void> => {
  const release = snapshot.release
  if (!release || snapshot.updating) return
  publish({ release, updating: true, failed: false })
  try {
    await command('accept', { ...release, fromVersion: currentVersion })
    // A full new document, at the exact route/query/fragment. The worker now serves
    // only the complete accepted release, independent of the browser HTTP cache.
    window.location.reload()
  } catch { publish({ release, updating: false, failed: true }) }
}

/** Native recovery reloads remain pinned; a deliberate Full refresh can reopen Cancel. */
export const requestNativeAdminRefresh = (): boolean => {
  if (!hasNativeAdminCache()) return false
  void checkNativeAdminUpdate(true)
  return true
}

export const installNativeAdminCache = (): void => {
  if (!import.meta.env.PROD || !isNativeShell() || installed) return
  installed = true
  // Older installed wrappers inject their own freshness checker. Claim its shared
  // guard before those scripts run, so they cannot silently override Cancel.
  ;(window as Window & { __nessieBuildFreshnessInstalled?: boolean }).__nessieBuildFreshnessInstalled = true
  const version = document.querySelector<HTMLMetaElement>('meta[name="nessie-admin-release"]')?.content
  if (!version || !HEX.test(version) || !('serviceWorker' in navigator)) return
  currentVersion = version
  worker = (async () => {
    const registration = await registerServiceWorker()
    const ready = registration.active ? registration : await navigator.serviceWorker.ready
    if (!ready.active) throw new Error('Native admin cache worker did not activate')
    return ready.active
  })()
  void worker.then(async () => {
    const status = await command<CacheStatus>('status', { version })
    if (status.active && status.active !== version) { window.location.reload(); return }
    if (!status.active) {
      // One complete initial download. It does not hold React, auth or the first paint.
      window.setTimeout(() => { void command('seed', { version }).catch(() => undefined) }, 1_500)
    }
    void navigator.storage?.persist?.().catch(() => false)
  }).catch(() => undefined)
  void checkNativeAdminUpdate()
  const whenVisible = () => {
    if (document.visibilityState === 'visible') void checkNativeAdminUpdate()
  }
  window.addEventListener('focus', whenVisible)
  window.addEventListener('pageshow', whenVisible)
  document.addEventListener('visibilitychange', whenVisible)
  window.addEventListener('nessie:native-app-foreground', whenVisible)
  window.addEventListener('vite:preloadError', () => { void checkNativeAdminUpdate(true, false) })
  window.addEventListener('nessie:admin-full-refresh', (event) => {
    if (requestNativeAdminRefresh()) event.preventDefault()
  })
  window.setInterval(whenVisible, CHECK_INTERVAL)
}
