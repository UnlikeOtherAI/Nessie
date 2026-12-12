import { T3EnvironmentError } from '../authorization/errors.js'

/** The caller supplies the deployment's trusted public origin, never a raw Host header. */
export const t3EnvironmentEndpoint = (publicOrigin: string, routeKey: string) => {
  let origin: URL
  try { origin = new URL(publicOrigin) } catch {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PUBLIC_URL_INVALID')
  }
  const localHttp = origin.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if ((origin.protocol !== 'https:' && !localHttp) || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash || !routeKey || routeKey === '.' || routeKey === '..') {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PUBLIC_URL_INVALID')
  }
  const httpBaseUrl = `${origin.origin}/t3/environments/${encodeURIComponent(routeKey)}/`
  const ws = new URL('ws', httpBaseUrl)
  ws.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
  return { httpBaseUrl, wsBaseUrl: ws.href, providerKind: 'manual' as const }
}

/** Structural target binding only, not DPoP signature or replay verification. */
export const requireT3PublicProofTarget = (input: {
  publicOrigin: string; routeKey: string; endpoint: 'token' | 'session' | 'websocket'
  publicUrl: string; method: string
}): void => {
  const endpoint = t3EnvironmentEndpoint(input.publicOrigin, input.routeKey)
  const expected = input.endpoint === 'websocket' ? new URL('ws', endpoint.httpBaseUrl).href
    : new URL(input.endpoint === 'token' ? 'oauth/token' : 'api/auth/session', endpoint.httpBaseUrl).href
  const method = input.endpoint === 'token' ? 'POST' : 'GET'
  if (input.publicUrl !== expected || input.method !== method) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
}
