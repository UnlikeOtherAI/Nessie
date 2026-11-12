import type {
  ExecutorSessionDetailRequest, ExecutorSessionDetailResolution, ExecutorT3DetailConnectable,
  ExecutorT3DetailConnected, ExecutorT3DetailIdentity, ExecutorT3DetailCredentialScope,
} from '@nessie/schemas/t3-session/detail'

export type DetailConnectionRejection = 'route_mismatch' | 'source_mismatch' | 'identity_changed'
  | 'scope_mismatch' | 'expired' | 'endpoint_mismatch' | 'credential_missing'

/** Presentation binding checks supplement server admission; they never turn metadata into a grant. */
export const checkSessionDetailResolution = (
  request: ExecutorSessionDetailRequest, resolution: ExecutorSessionDetailResolution,
): DetailConnectionRejection | null => {
  if (request.executorId !== resolution.identity.executorId || request.sessionId !== resolution.identity.sessionId) {
    return 'route_mismatch'
  }
  return request.sourceHint && request.sourceHint !== resolution.identity.source ? 'source_mismatch' : null
}

export const t3DetailIdentityKey = (identity: ExecutorT3DetailIdentity): string => JSON.stringify([
  identity.source, identity.executorId, identity.sessionId, identity.environmentId, identity.threadId,
  identity.physicalRootKey, identity.captureGeneration,
])

const scopeKey = (scope: ExecutorT3DetailCredentialScope): string => JSON.stringify([
  scope.kind, scope.environmentId, scope.kind === 'thread_read' ? scope.threadId : null,
])

const scopeMatchesIdentity = (
  scope: ExecutorT3DetailCredentialScope, identity: ExecutorT3DetailIdentity,
): boolean => scope.environmentId === identity.environmentId
  && (scope.kind === 'environment_owner' || scope.threadId === identity.threadId)

const matchesMount = (apiOrigin: string, routeKey: string, httpBaseUrl: string, wsBaseUrl: string): boolean => {
  try {
    const api = new URL(apiOrigin)
    const http = new URL(httpBaseUrl)
    const ws = new URL(wsBaseUrl)
    const path = `/t3/environments/${encodeURIComponent(routeKey)}/`
    return (api.protocol === 'https:' || api.protocol === 'http:')
      && !api.username && !api.password && !api.search && !api.hash
      && http.origin === api.origin && http.pathname === path
      && !http.username && !http.password && !http.search && !http.hash
      && ws.protocol === (api.protocol === 'https:' ? 'wss:' : 'ws:')
      && ws.host === api.host && ws.pathname === `${path}ws`
      && !ws.username && !ws.password && !ws.search && !ws.hash
  } catch {
    return false
  }
}

/** Call after the original connect codec decodes, before spending bootstrap material. */
export const checkT3DetailConnection = (
  expected: ExecutorT3DetailConnectable, received: ExecutorT3DetailConnected, apiOrigin: string, now: number,
): DetailConnectionRejection | null => {
  if (!expected.routeKey || !expected.identity.physicalRootKey || !expected.identity.captureGeneration
    || t3DetailIdentityKey(expected.identity) !== t3DetailIdentityKey(received.identity)
    || expected.routeKey !== received.routeKey
    || received.connection.environmentId !== expected.identity.environmentId) {
    return 'identity_changed'
  }
  if (!scopeMatchesIdentity(expected.credentialScope, expected.identity)
    || !scopeMatchesIdentity(received.credentialScope, received.identity)
    || scopeKey(expected.credentialScope) !== scopeKey(received.credentialScope)) return 'scope_mismatch'
  const admittedUntil = Date.parse(expected.authorizationExpiresAt)
  const connectedUntil = Date.parse(received.authorizationExpiresAt)
  const credentialUntil = Date.parse(received.connection.expiresAt)
  if (![now, admittedUntil, connectedUntil, credentialUntil].every(Number.isFinite)
    || admittedUntil <= now || connectedUntil <= now || credentialUntil <= now
    || credentialUntil > connectedUntil) return 'expired'
  if (!received.connection.credential) return 'credential_missing'
  const endpoint = received.connection.endpoint
  return matchesMount(apiOrigin, expected.routeKey, endpoint.httpBaseUrl, endpoint.wsBaseUrl)
    ? null : 'endpoint_mismatch'
}

/** Memory-only view lifetime key, never a query-cache key for bootstrap credentials. */
export const t3DetailScopeKey = (contentScopeKey: string, resolution: ExecutorT3DetailConnectable): string =>
  JSON.stringify([contentScopeKey, t3DetailIdentityKey(resolution.identity), resolution.routeKey,
    scopeKey(resolution.credentialScope), resolution.authorizationExpiresAt])
