import { readNativeShellInfo } from './native-shell'
import { isNativeShell } from './tenant-navigation'
import { refreshNativeServiceWorker, registerServiceWorker } from './web-push'

type Release = { schema: 1; version: string; manifestSha256: string; releaseVersion?: string }
type Operation = { id: string; version: string; status: string }
type CacheStatus = {
  protocol: number; active: string | null; selected: string | null; dismissed: string | null
  generation: number; maxOperationMs: number; operation?: Operation | null
  pinnedVersion?: string | null; cacheable?: boolean
}
type UpdateState = {
  release: Release | null; availableRelease?: Release | null; updating: boolean; failed: boolean
  currentVersion?: string | null; currentReleaseVersion?: string | null; apiFailure?: boolean
}
type Command = {
  action: string; version?: string; manifestSha256?: string; operationId?: string
  expectedGeneration?: number; deadline?: number
}
type PendingUpdate = { id: string; release: Release; epoch: number; uncertain?: boolean }
const EMPTY: UpdateState = { release: null, updating: false, failed: false }
const HEX = /^[a-f0-9]{64}$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const listeners = new Set<() => void>()
let snapshot = EMPTY
let installed = false
let registration: Promise<ServiceWorkerRegistration> | undefined
let readyTarget: ServiceWorker | undefined
let readiness: Promise<ServiceWorker> | undefined
let currentVersion: string | null = null
let currentReleaseVersion: string | null = null
let lastApiFailureCheck = -Infinity
let declinedVersion: string | undefined
const recoveryPrompts = new Set<string>()
let epoch = 0
let lastCheck = -Infinity
let checking: { epoch: number; manual: boolean; apiFailure: boolean; promise: Promise<void> } | undefined
let pendingUpdate: PendingUpdate | undefined
let reconciling: Promise<void> | undefined
let seedAttempt = 0
let seedRunning = false

class CacheError extends Error {
  constructor(readonly code: string) { super(code) }
}
const publish = (next: UpdateState): void => {
  snapshot = { ...next, availableRelease: next.availableRelease ?? next.release, currentVersion, currentReleaseVersion,
    apiFailure: next.apiFailure ?? (next.release?.version === snapshot.release?.version && snapshot.apiFailure) }
  listeners.forEach((listener) => listener())
}
export const nativeAdminUpdateSnapshot = (): UpdateState => snapshot
export const subscribeNativeAdminUpdate = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const hasNativeAdminCache = (): boolean => installed && registration !== undefined

const post = (target: ServiceWorker, message: Command, timeoutMs: number): Promise<CacheStatus> =>
  new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => {
      channel.port1.close(); reject(new CacheError('transport-timeout'))
    }, timeoutMs)
    channel.port1.onmessage = (event: MessageEvent<CacheStatus & { ok: boolean; code?: string }>) => {
      window.clearTimeout(timeout); channel.port1.close()
      if (!event.data.ok || event.data.protocol !== 1) reject(new CacheError(event.data.code ?? 'unsupported-worker'))
      else resolve(event.data)
    }
    target.postMessage({ type: 'nessie.native-admin-cache', ...message }, [channel.port2])
  })

const controlChange = (value: ServiceWorkerRegistration): Promise<void> => new Promise((resolve) => {
  const installing = value.installing
  const finish = () => {
    window.clearTimeout(timer)
    navigator.serviceWorker.removeEventListener('controllerchange', finish)
    value.removeEventListener('updatefound', finish)
    installing?.removeEventListener('statechange', finish)
    resolve()
  }
  const timer = window.setTimeout(finish, 500)
  navigator.serviceWorker.addEventListener('controllerchange', finish)
  value.addEventListener('updatefound', finish)
  installing?.addEventListener('statechange', finish)
})
const usableWorker = (worker: ServiceWorker): boolean => worker.state !== 'redundant'
const currentWorker = async (): Promise<ServiceWorker> => {
  if (!registration) throw new CacheError('unavailable')
  const value = await registration
  const candidate = navigator.serviceWorker.controller ?? value.active
  if (candidate && candidate === readyTarget && candidate.state !== 'redundant') return candidate
  if (readiness) return readiness
  const work = (async () => {
    const deadline = Date.now() + 20_000
    let requestedUpgrade = false
    while (Date.now() < deadline) {
      const target = navigator.serviceWorker.controller ?? value.active
      if (target && target.state !== 'redundant') {
        try {
          const status = await post(target, { action: 'status' }, 1_500)
          if (status.pinnedVersion === undefined || status.cacheable === undefined) throw new CacheError('unsupported-worker')
          if (target === (navigator.serviceWorker.controller ?? value.active) && usableWorker(target)) {
            if (value.updateViaCache !== 'all') void registerServiceWorker().catch(() => undefined)
            readyTarget = target; return target
          }
        } catch {
          if (!requestedUpgrade) {
            requestedUpgrade = true
            void refreshNativeServiceWorker(value).catch(() => undefined)
          }
        }
      }
      await controlChange(value)
    }
    throw new CacheError('unavailable')
  })()
  readiness = work
  try { return await work } finally { if (readiness === work) readiness = undefined }
}
const command = async (message: Command): Promise<CacheStatus> => post(await currentWorker(), message,
  message.deadline ? Math.max(5_000, message.deadline - Date.now() + 10_000) : 5_000)

/** Unknown completion stays busy until the durable operation is cancelled or confirmed. */
const reconcile = (): Promise<void> => {
  if (!pendingUpdate || reconciling) return reconciling ?? Promise.resolve()
  const pending = pendingUpdate
  pending.uncertain = true
  const work = (async () => {
    try {
      const result = await command({ action: 'cancel', operationId: pending.id, version: pending.release.version })
      if (pendingUpdate?.id !== pending.id) return
      pendingUpdate = undefined
      if (result.operation?.status === 'committed') window.location.reload()
      else if (epoch === pending.epoch) publish({ release: pending.release, updating: false, failed: true })
    } catch {
      window.setTimeout(() => { if (pendingUpdate?.id === pending.id) void reconcile() }, 2_000)
    }
  })()
  reconciling = work
  return work.finally(() => { if (reconciling === work) reconciling = undefined })
}
const latestRelease = async (): Promise<Release> => {
  const response = await fetch('/.nessie-native-admin-version.json', { cache: 'no-store', credentials: 'omit',
    redirect: 'error', signal: AbortSignal.timeout(1_000) })
  if (!response.ok || Number(response.headers.get('content-length')) > 1024) throw new CacheError('version-unavailable')
  const text = await response.text()
  if (text.length > 1024) throw new CacheError('invalid-version')
  const release = JSON.parse(text) as Partial<Release>
  if (release.schema !== 1 || typeof release.version !== 'string' || !HEX.test(release.version)
    || typeof release.manifestSha256 !== 'string' || !HEX.test(release.manifestSha256)) throw new CacheError('invalid-version')
  if (release.releaseVersion !== undefined && !SEMVER.test(release.releaseVersion)) throw new CacheError('invalid-version')
  return release as Release
}
const readCurrentReleaseVersion = async (): Promise<void> => {
  if (currentReleaseVersion || !currentVersion) return
  try {
    const response = await fetch(`/.nessie-native-admin/releases/${currentVersion}.json`, {
      cache: 'force-cache', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(1_000),
    })
    if (!response.ok) return
    const text = await response.text()
    if (text.length > 1024) return
    const record = JSON.parse(text) as { version?: string; releaseVersion?: string }
    if (record.version === currentVersion && record.releaseVersion && SEMVER.test(record.releaseVersion)) {
      currentReleaseVersion = record.releaseVersion
    }
  } catch { /* Releases installed before numbering have no numeric version. */ }
}
export const checkNativeAdminUpdate = (manual = false, reloadIfCurrent = manual, apiFailure = false): Promise<void> => {
  // The native app owns release prompts. Keep repair of its pinned fallback
  // document, but never offer or activate a new web bundle in these builds.
  if (readNativeShellInfo()?.nativeReleaseNotes === 1) return Promise.resolve()
  if (!registration || !currentVersion || snapshot.updating) return Promise.resolve()
  if (checking?.epoch === epoch) {
    if ((!manual || checking.manual) && (!apiFailure || checking.apiFailure)) return checking.promise
    const previous = checking
    return previous.promise.then(() => {
      if (epoch !== previous.epoch) return
      if (checking === previous) checking = undefined
      return checkNativeAdminUpdate(true, reloadIfCurrent, apiFailure)
    })
  }
  if (!manual && Date.now() - lastCheck < 30_000) return Promise.resolve()
  lastCheck = Date.now()
  const captured = epoch
  const work = (async () => {
    try {
      const [release, status] = await Promise.all([
        latestRelease(), command({ action: 'status', version: currentVersion! }), readCurrentReleaseVersion(),
      ])
      if (captured !== epoch || snapshot.updating) return
      if (status.cacheable === false) return
      const declined = status.dismissed === release.version || declinedVersion === release.version
      if (release.version !== currentVersion && (manual || !declined)) {
        // Discovery must not reset a decision or retry error already on screen.
        if (snapshot.release?.version === release.version) return
        if (apiFailure && recoveryPrompts.has(release.version)) return
        if (apiFailure) recoveryPrompts.add(release.version)
        publish({ release, updating: false, failed: false, apiFailure })
      } else {
        if (release.version === currentVersion) publish(EMPTY)
        else if (snapshot.release?.version !== release.version) publish({ ...EMPTY, availableRelease: release })
        if (reloadIfCurrent) window.location.reload()
      }
    } catch { if (captured === epoch && reloadIfCurrent) window.location.reload() }
  })()
  const check = { epoch: captured, manual, apiFailure, promise: work }
  checking = check
  return work.finally(() => { if (checking === check) checking = undefined })
}
/** A failed read can reopen a declined update once per candidate in this document. */
export const checkNativeAdminUpdateAfterApiFailure = (): void => {
  if (!hasNativeAdminCache() || snapshot.updating || Date.now() - lastApiFailureCheck < 60_000) return
  lastApiFailureCheck = Date.now()
  void checkNativeAdminUpdate(true, false, true)
}
/** "Not now" closes the prompt whatever the worker says; it only remembers the answer for the next document. */
export const dismissNativeAdminUpdate = async (): Promise<void> => {
  const release = snapshot.release
  if (!release || snapshot.updating) return
  ++epoch
  declinedVersion = release.version
  publish({ ...EMPTY, availableRelease: release })
  await command({ action: 'dismiss', version: release.version }).catch(() => undefined)
}
/** Reopen the known candidate without requiring another successful network check. */
export const showNativeAdminUpdate = (): void => {
  if (!snapshot.availableRelease || snapshot.updating) return
  ++epoch
  publish({ release: snapshot.availableRelease, updating: false, failed: false })
}
export const acceptNativeAdminUpdate = async (): Promise<void> => {
  const release = snapshot.release
  if (!release || snapshot.updating) return
  const captured = ++epoch
  const pending: PendingUpdate = { id: crypto.randomUUID(), release, epoch: captured }
  pendingUpdate = pending
  publish({ release, updating: true, failed: false })
  try {
    const status = await command({ action: 'status', version: currentVersion! })
    if (pendingUpdate?.id !== pending.id) return
    const result = await command({ action: 'accept', version: release.version, manifestSha256: release.manifestSha256,
      operationId: pending.id, expectedGeneration: status.generation,
      deadline: Date.now() + Math.min(status.maxOperationMs, 4 * 60 * 1000) })
    if (pendingUpdate?.id !== pending.id) return
    pendingUpdate = undefined
    if (result.operation?.status === 'committed') window.location.reload()
    else publish({ release, updating: false, failed: true })
  } catch { if (pendingUpdate?.id === pending.id) await reconcile() }
}
const seed = async (): Promise<void> => {
  if (!registration || !currentVersion || seedRunning) return
  seedRunning = true
  try {
    const status = await command({ action: 'status', version: currentVersion })
    if (status.cacheable === false) return
    if (status.selected && status.selected !== currentVersion && status.pinnedVersion !== currentVersion) {
      window.location.reload(); return
    }
    await command({ action: 'seed', version: currentVersion, operationId: crypto.randomUUID(),
      expectedGeneration: status.generation, deadline: Date.now() + Math.min(status.maxOperationMs, 4 * 60 * 1000) })
  } catch {
    seedAttempt += 1
    window.setTimeout(() => { void seed() }, Math.min(60_000, 1_000 * 2 ** Math.min(seedAttempt, 6)))
  } finally { seedRunning = false }
}
export const requestNativeAdminRefresh = (): boolean => {
  if (!hasNativeAdminCache() || readNativeShellInfo()?.nativeReleaseNotes === 1) return false
  if (snapshot.updating) window.location.reload()
  else void checkNativeAdminUpdate(true)
  return true
}
export const installNativeAdminCache = (): void => {
  if (!import.meta.env.PROD || !isNativeShell() || installed) return
  installed = true
  ;(window as Window & { __nessieBuildFreshnessInstalled?: boolean }).__nessieBuildFreshnessInstalled = true
  const version = document.querySelector<HTMLMetaElement>('meta[name="nessie-admin-release"]')?.content
  if (!version || !HEX.test(version) || !('serviceWorker' in navigator)) return
  currentVersion = version
  registration = (async () => {
    const existing = await navigator.serviceWorker.getRegistration('/')
    if (!existing) return registerServiceWorker()
    void registerServiceWorker().catch(() => undefined)
    return existing
  })()
  void currentWorker().then(() => {
    window.setTimeout(() => { void seed() }, 1_500)
    void navigator.storage?.persist?.().catch(() => false)
  }).catch(() => { window.setTimeout(() => { void seed() }, 5_000) })
  void checkNativeAdminUpdate()
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    readyTarget = undefined; readiness = undefined
    void command({ action: 'status', version }).catch(() => undefined)
    if (pendingUpdate) void reconcile()
    else void seed()
  })
  const whenVisible = () => {
    if (document.visibilityState !== 'visible') return
    if (pendingUpdate?.uncertain) void reconcile()
    else if (pendingUpdate) return
    else { void checkNativeAdminUpdate(); void seed() }
  }
  window.addEventListener('focus', whenVisible)
  window.addEventListener('pageshow', whenVisible)
  document.addEventListener('visibilitychange', whenVisible)
  window.addEventListener('nessie:native-app-foreground', whenVisible)
  window.addEventListener('vite:preloadError', () => { void checkNativeAdminUpdate(true, false) })
  window.addEventListener('nessie:admin-full-refresh', (event) => {
    if (requestNativeAdminRefresh()) event.preventDefault()
  })
  window.setInterval(whenVisible, 5 * 60 * 1000)
}
