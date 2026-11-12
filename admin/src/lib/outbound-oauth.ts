import type { ApiClient, ApiResponseDataSchema } from '@nessie/client-core'
import { isDesktopApp } from './desktop'
import { isReactNativeWebView } from './native-shell'
import { assertCurrentTeamContent, readTeamContentContext, scopedContentStorageKey } from './team-content-context'

const TTL = 10 * 60_000
const KEY = 'outbound-oauth'
type Pending = {
  browser?: boolean; failed?: boolean; connectionId?: string
  verifier: string; callbackPath: string; expiresAt: number
}
const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

/** Explicit route contracts, never provider/content heuristics. */
export const outboundOAuthCallbackPath = (startPath: string): string | null => {
  const comms = /^\/api\/comms\/connections\/(google|microsoft|slack)\/start$/.exec(startPath)
  if (comms) return '/api/comms/connections/' + comms[1] + '/callback'
  if (startPath === '/api/comms/meta/connect') return '/api/comms/meta/callback'
  const source = /^\/api\/comms\/import-sources\/(mailchimp|linkedin)\/connect$/.exec(startPath)
  if (source) return '/api/comms/import-sources/' + source[1] + '/callback'
  if ([
    /^\/api\/mcp\/instances\/[^/]+\/oauth\/start$/,
    /^\/api\/(?:apps\/[^/]+\/connect|app-connections\/[^/]+\/reconnect)$/,
    /^\/api\/agent-app-connection-requests\/[^/]+\/(?:begin|client)$/,
  ].some(pattern => pattern.test(startPath))) {
    return '/api/mcp/oauth/callback'
  }
  return null
}

const pendingRecords = (key: string): Record<string, Pending> => {
  try {
    const records = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, Pending>
    return Object.fromEntries(Object.entries(records).filter(([, value]) => value.expiresAt > Date.now()
      && typeof value.verifier === 'string' && typeof value.callbackPath === 'string'))
  } catch { return {} }
}

/** Keep the verifier on the origin client before launching. Only its public challenge leaves this client at start. */
export const withOutboundOAuthPost = (post: ApiClient['post']): ApiClient['post'] => async <T>(
  startPath: string, body?: unknown, headers?: Record<string, string>,
  schema?: ApiResponseDataSchema<T>, options?: Parameters<ApiClient['post']>[4],
): Promise<T> => {
  const callbackPath = outboundOAuthCallbackPath(startPath)
  if (!callbackPath) {
    return post(startPath, body, headers, schema, options) as Promise<T>
  }
  const context = readTeamContentContext()
  const key = scopedContentStorageKey(KEY, context)
  if (!key) throw new Error('Choose a team before connecting an account.')
  const native = isDesktopApp() || isReactNativeWebView()
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  assertCurrentTeamContent(context)
  const result = await post<T>(startPath, body, native ? { ...headers, 'X-Nessie-OAuth-Challenge': challenge } : headers, schema, options)
  assertCurrentTeamContent(context)
  const value = result as { authorizeUrl?: string; authorizationUrl?: string; connectionId?: string }
  const url = value?.authorizeUrl ?? value?.authorizationUrl
  if (url) {
    const state = new URL(url).searchParams.get('state')
    if (!state) throw new Error('The connection did not return its sign-in state.')
    const records = pendingRecords(key)
    if (Object.values(records).filter(record => record.verifier || record.browser).length >= 16) throw new Error('Finish a pending connection before starting another.')
    records[state] = { callbackPath, verifier: native ? verifier : '', browser: !native, connectionId: value.connectionId, expiresAt: Date.now() + TTL }
    localStorage.setItem(key, JSON.stringify(records))
  }
  return result
}

/** True means a connector callback; it must never enter login or replace the current session. */
export const completeNativeConnectionCallback = async (value: string, post: ApiClient['post']): Promise<boolean> => {
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.protocol !== 'nessie:' || url.hostname !== 'auth' || url.pathname !== '/callback'
    || url.username || url.password || url.port || url.hash) return false
  const kind = url.searchParams.get('kind')
  const state = url.searchParams.get('state')
  const key = scopedContentStorageKey(KEY)
  const records = key ? pendingRecords(key) : {}
  const pending = state ? records[state] : undefined
  if (kind !== 'connection' && !pending) return false
  if (!pending || !key || !state) throw new Error('The initiating connection is unavailable in this team.')
  if (!pending.verifier) return true
  if (url.searchParams.getAll('state').length !== 1) return true
  const proof = url.searchParams.get('proof')
  if (kind === 'connection') {
    if (url.searchParams.getAll('kind').length !== 1 || url.searchParams.getAll('proof').length !== 1
      || !proof || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return true
    const result = await post<{ completed: boolean }>(pending.callbackPath + '/complete',
      { state, verifier: pending.verifier, proof }).finally(() => {
      window.dispatchEvent(new CustomEvent('nessie:connection-oauth-complete'))
    })
    localStorage.setItem(key, JSON.stringify({ ...pendingRecords(key), [state]: { ...pending, verifier: '' } }))
    if (!result.completed) throw new Error('The connection did not finish.')
    return true
  }
  // Native auth-session cancellation/error carries the launch state, but no proof or code.
  if (url.searchParams.has('error')) {
    localStorage.setItem(key, JSON.stringify({ ...pendingRecords(key), [state]: { ...pending, verifier: '' } }))
    return true
  }
  return true
}

export const hasPendingOutboundOAuth = (state: string): boolean => {
  const key = scopedContentStorageKey(KEY)
  return Boolean(key && pendingRecords(key)[state]?.verifier)
}

/** Browser return uses HttpOnly proofs; only state and the callback route are kept on the client. */
export const completePendingBrowserConnections = async (post: ApiClient['post']): Promise<boolean> => {
  if (isDesktopApp() || isReactNativeWebView()) return false
  const context = readTeamContentContext()
  const key = scopedContentStorageKey(KEY, context)
  if (!key) return false
  let settled = false
  for (const [state, pending] of Object.entries(pendingRecords(key))) {
    if (!pending.browser) continue
    assertCurrentTeamContent(context)
    let failed = false
    try {
      const result = await post<{ pending?: boolean; completed?: boolean }>(pending.callbackPath + '/complete', { state })
      assertCurrentTeamContent(context)
      if (result.pending) continue
      failed = result.completed !== true
    } catch (error) {
      assertCurrentTeamContent(context)
      // A mismatch or already-claimed attempt needs a new explicit sign-in. Transient failures keep the pending record.
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'OAUTH_CLIENT_MISMATCH')) continue
      failed = true
    }
    const records = pendingRecords(key)
    // A losing claim in another tab must not overwrite the successful claimant.
    // Conversely, the winner may replace a refusal that arrived before its response.
    if (failed && !records[state]?.browser) continue
    if (pending.connectionId && records[state]) records[state] = { ...pending, browser: false, failed }
    else delete records[state]
    localStorage.setItem(key, JSON.stringify(records))
    settled = true
    window.dispatchEvent(new CustomEvent('nessie:connection-oauth-complete'))
  }
  return settled
}

/** An old connected account is not proof that this browser's current consent attempt completed. */
export const browserConnectionCompletion = (connectionId: string): 'pending' | 'failed' | null => {
  const key = scopedContentStorageKey(KEY)
  const latest = key
    ? Object.values(pendingRecords(key)).filter(record => record.connectionId === connectionId).at(-1) : undefined
  return latest?.browser ? 'pending' : latest?.failed ? 'failed' : null
}
