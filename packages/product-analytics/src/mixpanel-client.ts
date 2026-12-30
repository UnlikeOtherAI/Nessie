/**
 * Strict, zero-dependency, browser-portable Mixpanel HTTP `/track` client.
 *
 * Security & privacy invariants:
 * - Strictly opt-in: disabled unless `enabled === true` and `token` is non-empty.
 * - Region-aware: defaults to EU residency (`https://api-eu.mixpanel.com/track?ip=0`)
 *   and supports US (`https://api.mixpanel.com/track?ip=0`) or an explicit HTTPS host.
 * - Always sends `ip=0`, `credentials: 'omit'`, and `referrerPolicy: 'no-referrer'`.
 * - Respects Do Not Track, Global Privacy Control, user opt-out storage, and optional consent hooks.
 * - Passes every event and property through `sanitizeEventProperties` before serialization.
 * - Never throws or surfaces errors to callers (safe on adblockers, offline installs, or blocked storage).
 */

import {
  sanitizeEventProperties,
  type AllowedPrimitive,
  type EventCatalog,
  type EventPropertySchema,
  type InferEventProps,
} from './sanitizer.js'

export type MixpanelRegion = 'eu' | 'us'

export const MIXPANEL_API_HOSTS: Readonly<Record<MixpanelRegion, string>> = {
  eu: 'https://api-eu.mixpanel.com',
  us: 'https://api.mixpanel.com',
}

export const DEFAULT_OPT_OUT_STORAGE_KEY = 'nessie.analytics.optOut'
export const DEFAULT_SESSION_ID_STORAGE_KEY = 'nessie.analytics.sessionId'

export interface MixpanelTrackEventPayload {
  readonly event: string
  readonly properties: Readonly<Record<string, AllowedPrimitive>>
}

export interface MixpanelStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface MixpanelNavigatorLike {
  readonly doNotTrack?: string | null
  readonly globalPrivacyControl?: boolean
  readonly sendBeacon?: (url: string, data?: BodyInit | null) => boolean
}

export interface MixpanelWindowLike {
  readonly doNotTrack?: string | null
}

export interface MixpanelFetchInit {
  readonly method: 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
  readonly keepalive: true
  readonly mode: 'cors'
  readonly credentials: 'omit'
  readonly referrerPolicy: 'no-referrer'
  readonly redirect: 'error'
}

export type MixpanelFetchLike = (url: string, init: MixpanelFetchInit) => Promise<unknown> | unknown

export interface MixpanelClientOptions<
  TCatalog extends EventCatalog,
  TContext extends EventPropertySchema = EventPropertySchema,
> {
  readonly enabled: boolean
  readonly token: string
  readonly region?: MixpanelRegion
  readonly apiHost?: string
  readonly catalog: TCatalog
  readonly contextSchema?: TContext
  readonly optOutStorageKey?: string
  readonly sessionIdStorageKey?: string
  /** Optional consent gate (for example, website cookie-banner consent). Defaults to true when omitted. */
  readonly hasConsent?: () => boolean
  readonly fetcher?: MixpanelFetchLike | null
  readonly localStorage?: MixpanelStorageLike | null
  readonly sessionStorage?: MixpanelStorageLike | null
  readonly navigator?: MixpanelNavigatorLike | null
  readonly window?: MixpanelWindowLike | null
  readonly now?: () => number
  readonly randomId?: () => string
}

export interface TrackOptions {
  /** Prefer `navigator.sendBeacon` when available (useful on page unload / outbound links). */
  readonly preferBeacon?: boolean
}

export interface MixpanelClient<
  TCatalog extends EventCatalog,
  TContext extends EventPropertySchema = EventPropertySchema,
> {
  /** True when build/runtime config has analytics enabled with a valid token and endpoint. */
  isConfigured(): boolean
  /** True when configured AND consent is granted AND neither DNT/GPC nor local user opt-out is active. */
  isEnabled(): boolean
  isDntActive(): boolean
  isOptedOut(): boolean
  setOptOut(optOut: boolean): void
  getRegion(): MixpanelRegion
  getEndpoint(): string | null
  track<E extends keyof TCatalog & string>(
    event: E,
    props?: InferEventProps<TCatalog[E]> & InferEventProps<TContext>,
    options?: TrackOptions,
  ): boolean
}

/**
 * Resolves the Mixpanel `/track` ingestion URL for the selected region or explicit host.
 * Always enforces HTTPS (rejects credentials, fragments, control chars, non-HTTPS schemes) and appends `ip=0`.
 */
export function resolveMixpanelTrackUrl(
  region: MixpanelRegion = 'eu',
  apiHost?: string,
): string | null {
  const raw = apiHost?.trim() ? apiHost.trim() : MIXPANEL_API_HOSTS[region]
  if (!raw || /[\r\n\0]/.test(raw)) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) {
    return null
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  parsed.pathname = cleanPath === '' ? '/track' : cleanPath
  parsed.searchParams.set('ip', '0')
  return parsed.toString()
}

/** Checks browser Do Not Track and Global Privacy Control signals. */
export function isDoNotTrackEnabled(
  nav?: MixpanelNavigatorLike | null,
  win?: MixpanelWindowLike | null,
): boolean {
  try {
    const n: MixpanelNavigatorLike | null =
      nav === undefined
        ? (typeof navigator !== 'undefined' ? (navigator as MixpanelNavigatorLike) : null)
        : nav
    const w: MixpanelWindowLike | null =
      win === undefined
        ? (typeof window !== 'undefined' ? (window as MixpanelWindowLike) : null)
        : win
    if (n?.globalPrivacyControl === true) return true
    const raw = n?.doNotTrack ?? w?.doNotTrack ?? null
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase()
      if (normalized === '1' || normalized === 'yes') return true
    }
  } catch {
    // Never throw if globals are restricted.
  }
  return false
}

function defaultRandomId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // Fall back below when crypto.randomUUID is unavailable.
  }
  const bytes = new Uint8Array(16)
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes)
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
    }
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function safeStorage(getter: () => MixpanelStorageLike | undefined): MixpanelStorageLike | null {
  try {
    return getter() ?? null
  } catch {
    return null
  }
}

export function createMixpanelClient<
  TCatalog extends EventCatalog,
  TContext extends EventPropertySchema = EventPropertySchema,
>(options: MixpanelClientOptions<TCatalog, TContext>): MixpanelClient<TCatalog, TContext> {
  const region: MixpanelRegion = options.region === 'us' ? 'us' : 'eu'
  const token = options.token.trim()
  const endpoint = resolveMixpanelTrackUrl(region, options.apiHost)
  const configured = options.enabled === true && token.length > 0 && endpoint !== null

  const optOutKey = options.optOutStorageKey ?? DEFAULT_OPT_OUT_STORAGE_KEY
  const sessionKey = options.sessionIdStorageKey ?? DEFAULT_SESSION_ID_STORAGE_KEY
  const getLocal = () =>
    options.localStorage === undefined
      ? safeStorage(() => (typeof localStorage !== 'undefined' ? localStorage : undefined))
      : options.localStorage
  const getSession = () =>
    options.sessionStorage === undefined
      ? safeStorage(() => (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined))
      : options.sessionStorage
  const getNav = () =>
    options.navigator === undefined
      ? (typeof navigator !== 'undefined' ? (navigator as MixpanelNavigatorLike) : null)
      : options.navigator
  const getWin = () =>
    options.window === undefined
      ? (typeof window !== 'undefined' ? (window as MixpanelWindowLike) : null)
      : options.window
  const now = options.now ?? (() => Date.now())
  const randomId = options.randomId ?? defaultRandomId

  let memoryOptOut: boolean | null = null
  let memorySessionId: string | null = null

  function isOptedOut(): boolean {
    if (memoryOptOut !== null) return memoryOptOut
    try {
      return getLocal()?.getItem(optOutKey) === '1'
    } catch {
      return false
    }
  }

  function setOptOut(optOut: boolean): void {
    memoryOptOut = optOut
    try {
      const store = getLocal()
      if (!store) return
      if (optOut) store.setItem(optOutKey, '1')
      else store.removeItem(optOutKey)
    } catch {
      // Storage blocked; in-memory opt-out still applies for this session.
    }
  }

  function isDntActive(): boolean {
    return isDoNotTrackEnabled(getNav(), getWin())
  }

  function checkConsent(): boolean {
    if (!options.hasConsent) return true
    try {
      return options.hasConsent() === true
    } catch {
      return false
    }
  }

  function isEnabled(): boolean {
    return configured && checkConsent() && !isOptedOut() && !isDntActive()
  }

  function getAnonymousSessionId(): string {
    if (memorySessionId) return memorySessionId
    try {
      const store = getSession()
      const existing = store?.getItem(sessionKey)
      if (existing && /^[a-z0-9-]{8,64}$/i.test(existing)) {
        memorySessionId = existing
        return existing
      }
      const created = `anon-${randomId()}`
      memorySessionId = created
      store?.setItem(sessionKey, created)
      return created
    } catch {
      const created = `anon-${randomId()}`
      memorySessionId = created
      return created
    }
  }

  function dispatch(payload: MixpanelTrackEventPayload, preferBeacon: boolean): boolean {
    if (!endpoint) return false
    const encoded = new URLSearchParams({ data: JSON.stringify([payload]) })
    const nav = getNav()
    const fetchFn = options.fetcher ?? undefined

    if (preferBeacon && typeof nav?.sendBeacon === 'function') {
      try {
        if (nav.sendBeacon(endpoint, encoded)) return true
      } catch {
        // Fall through to fetch below.
      }
    }

    if (typeof fetchFn === 'function') {
      try {
        const result = fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: encoded.toString(),
          keepalive: true,
          mode: 'cors',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        })
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch(() => undefined)
        }
        return true
      } catch {
        // Fall back to sendBeacon below on synchronous fetch failures.
      }
    }

    if (!preferBeacon && typeof nav?.sendBeacon === 'function') {
      try {
        return Boolean(nav.sendBeacon(endpoint, encoded))
      } catch {
        return false
      }
    }
    return false
  }

  function track<E extends keyof TCatalog & string>(
    event: E,
    props?: InferEventProps<TCatalog[E]> & InferEventProps<TContext>,
    trackOptions?: TrackOptions,
  ): boolean {
    if (!isEnabled()) return false
    const sanitized = sanitizeEventProperties(
      event,
      props as Readonly<Record<string, unknown>> | undefined,
      options.catalog,
      options.contextSchema,
    )
    if (sanitized === null) return false

    const payload: MixpanelTrackEventPayload = {
      event,
      properties: {
        ...sanitized,
        // Set Mixpanel reserved properties last so callers can never override them.
        token,
        distinct_id: getAnonymousSessionId(),
        time: Math.floor(now() / 1000),
        $insert_id: randomId(),
      },
    }
    return dispatch(payload, trackOptions?.preferBeacon === true)
  }

  return {
    isConfigured: () => configured,
    isEnabled,
    isDntActive,
    isOptedOut,
    setOptOut,
    getRegion: () => region,
    getEndpoint: () => endpoint,
    track,
  }
}
