import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import type { CommsProvider } from '@nessie/schemas'
import { isDesktopApp } from './desktop'
import { readNativeShellInfo } from './native-shell'
import { readTeamContentContext, scopedContentStorageKey, type TeamContentContext } from './team-content-context'

const expiresAfterMs = 10 * 60 * 1000
const statePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const providers = new Set(['google', 'microsoft', 'slack'])
const safePath = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2048 && /^\/(?![/\\])/.test(value)
  && !/[\\\u0000-\u001f\u007f]/.test(value)
  && !/^\/(?:\/|%2f|%5c)/i.test(new URL(value, 'https://native.invalid').pathname)

export const nativeConsentApp = (): 'nessie' | 'family' =>
  readNativeShellInfo()?.app === 'family' ? 'family' : 'nessie'

export const nativeConsentTransport = (): 'browser' | 'session' | null =>
  isDesktopApp() ? 'browser' : readNativeShellInfo()?.consentReturn === true
    ? (readNativeShellInfo()?.platform === 'ios' ? 'session' : 'browser') : null

type PendingConsent = { state: string; provider: CommsProvider; path: string; successPath?: string; expiresAt: number }
type FinishedConsent = { path: string; connected: boolean; retryReturnPath?: string }
const storageKey = () => scopedContentStorageKey('pending-consent')

export const rememberNativeConsent = (
  state: string, provider: CommsProvider, path: string, successPath?: unknown,
): boolean => {
  const key = storageKey()
  if (!key || !safePath(path)) return false
  try {
    const pending: PendingConsent = { state, provider, path, expiresAt: Date.now() + expiresAfterMs }
    if (safePath(successPath)) pending.successPath = successPath
    localStorage.setItem(key, JSON.stringify(pending))
    return true
  } catch {
    return false
  }
}

export const isNativeConsentReturn = (url: string, app: 'nessie' | 'family'): boolean =>
  url.startsWith(`${nativeConsentCallbackUrl(app)}?`)

export const NATIVE_CONSENT_REFRESH_EVENT = 'nessie:native-consent-refresh'
const pendingRefresh = new WeakSet<TeamContentContext>()
export const requestNativeConsentRefresh = (): void => {
  pendingRefresh.add(readTeamContentContext())
  window.dispatchEvent(new Event(NATIVE_CONSENT_REFRESH_EVENT))
}
export const takeNativeConsentRefresh = (context: TeamContentContext): boolean => pendingRefresh.delete(context)

/** The browser supplies an outcome, while only this app can supply the pending route. */
export const finishNativeConsent = (value: string): FinishedConsent | null => {
  if (!isNativeConsentReturn(value, nativeConsentApp())) return null
  const key = storageKey()
  if (!key) return null
  try {
    const url = new URL(value)
    const state = url.searchParams.get('state') ?? ''
    if (url.hash || !statePattern.test(state)) return null
    const stored = localStorage.getItem(key)
    if (!stored) return null
    const pending = JSON.parse(stored) as Partial<PendingConsent> | null
    if (!pending?.provider || !providers.has(pending.provider) || pending.state !== state) return null
    const connected = url.searchParams.get('connected')
    const provider = url.searchParams.get('provider')
    if ((connected && connected !== pending.provider) || (provider && provider !== pending.provider)) return null
    localStorage.removeItem(key)
    if (typeof pending.expiresAt !== 'number' || pending.expiresAt < Date.now() || !safePath(pending.path)) {
      return null
    }
    const successPath = safePath(pending.successPath) ? pending.successPath : undefined
    if (connected && successPath) return { path: successPath, connected: true }

    const dest = new URL(pending.path, 'https://native.invalid')
    for (const key of ['connected', 'error', 'provider']) dest.searchParams.delete(key)
    if (connected) {
      dest.searchParams.set('connected', connected)
    } else {
      const error = url.searchParams.get('error') ?? ''
      dest.searchParams.set('error', /^[a-z_]{1,40}$/.test(error) ? error : 'connect_failed')
      dest.searchParams.set('provider', pending.provider)
    }
    return {
      path: `${dest.pathname}${dest.search}${dest.hash}`,
      connected: Boolean(connected),
      retryReturnPath: successPath,
    }
  } catch {
    return null
  }
}
