import type { FastifyRequest } from 'fastify'

/**
 * WebSocket subprotocol carrying a bearer credential for browser and React
 * Native clients that cannot attach an `Authorization` header on upgrade.
 *
 * Clients open `new WebSocket(url, ['nessie.bearer', token])`. The server
 * selects ONLY `'nessie.bearer'` in `Sec-WebSocket-Protocol` and never echoes
 * the credential back in the 101 response.
 */
export const WEBSOCKET_BEARER_SUBPROTOCOL = 'nessie.bearer'

/**
 * `@fastify/websocket` (`ws`) `handleProtocols` callback.
 *
 * When a client offers `['nessie.bearer', <token>]`, we MUST select
 * `'nessie.bearer'` so the browser completes the RFC 6455 handshake without
 * reflecting the bearer credential back in the response header.
 */
export const selectWebsocketSubprotocol = (protocols: Set<string>): string | false => {
  if (protocols.has(WEBSOCKET_BEARER_SUBPROTOCOL)) {
    return WEBSOCKET_BEARER_SUBPROTOCOL
  }
  const first = protocols.values().next().value
  return typeof first === 'string' && first.length > 0 ? first : false
}

export const extractWebsocketSubprotocolToken = (
  header: string | string[] | undefined,
): string | null => {
  const raw = Array.isArray(header) ? header.join(',') : header
  if (!raw) return null
  const items = raw.split(',').map((part) => part.trim()).filter(Boolean)
  const markerIndex = items.indexOf(WEBSOCKET_BEARER_SUBPROTOCOL)
  if (markerIndex < 0) return null
  const token = items[markerIndex + 1]
  if (!token || token === WEBSOCKET_BEARER_SUBPROTOCOL) return null
  return token
}

const isWebsocketTokenUpgrade = (request: FastifyRequest): boolean =>
  request.routeOptions?.config?.websocketToken === true
  && request.headers.upgrade?.toLowerCase() === 'websocket'

/**
 * Reads a WebSocket upgrade credential on routes opted in via
 * `config.websocketToken = true`.
 *
 * Order of precedence (callers check `Authorization: Bearer` first):
 * 1. `Sec-WebSocket-Protocol: nessie.bearer, <token>`
 * 2. Legacy `?token=<token>` query parameter (kept during migration so older
 *    desktop/mobile builds keep connecting; emits telemetry for Step 3 removal).
 */
export const getWebsocketUpgradeToken = (
  request: FastifyRequest,
  options?: { logLegacyQuery?: boolean },
): string | null => {
  if (!isWebsocketTokenUpgrade(request)) return null

  const subprotocolToken = extractWebsocketSubprotocolToken(
    request.headers['sec-websocket-protocol'],
  )
  if (subprotocolToken) return subprotocolToken

  const query = request.query as { token?: unknown } | undefined
  if (query && typeof query.token === 'string') {
    const trimmed = query.token.trim()
    if (trimmed.length > 0) {
      if (options?.logLegacyQuery) {
        request.log?.info(
          { event: 'legacy_ws_query_token', route: request.routeOptions?.url ?? 'unknown' },
          'WebSocket authenticated via legacy query token',
        )
      }
      return trimmed
    }
  }
  return null
}
