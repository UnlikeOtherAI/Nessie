import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { McpHttpSpec } from '../types.js'
import { safeMcpFetch } from './safe-fetch.js'

/**
 * The capabilities a stateless connection declares (`McpHttpSpec.statelessMcp`),
 * in the `initialize` handshake and in every request's `_meta`. `elicitation`
 * is declared because a stateless server (DeepCRM) answers an approval-gated
 * call with an MRTR `input_required` result only to a client that says it can
 * collect the answer; no handler is registered, because such a server never
 * sends `elicitation/create` as a request of its own. Any other connection
 * declares nothing: a stateful server that elicits mid-call would otherwise
 * be answered method-not-found.
 */
export const MCP_CLIENT_CAPABILITIES = { elicitation: {} } as const

/**
 * The stateless protocol revision the per-request `_meta` names (MCP
 * 2026-07-28). A server on an older revision ignores unknown `_meta` keys and
 * unknown headers; one on this revision refuses a request that lacks them.
 */
export const MCP_REQUEST_PROTOCOL_VERSION = '2026-07-28'

/** The SDK's fetch seam, as the connection spec already types it. */
type McpFetch = NonNullable<McpHttpSpec['fetchImpl']>

const PROTOCOL_VERSION_META_KEY = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_CAPABILITIES_META_KEY = 'io.modelcontextprotocol/clientCapabilities'

const jsonObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

/** The name a method addresses, for the `Mcp-Name` header. */
const addressedName = (method: string, params: Record<string, unknown>): string | null => {
  const value = method === 'resources/read' ? params.uri : params.name
  return (method === 'tools/call' || method === 'prompts/get' || method === 'resources/read')
    && typeof value === 'string' && value.length > 0
    ? value
    : null
}

/**
 * Stamp every POST the SDK sends with what a stateless MCP server requires of
 * each request: the `Mcp-Method` and `Mcp-Name` headers mirroring the body,
 * and `_meta` naming the protocol revision and the client's capabilities.
 *
 * Done at the fetch seam rather than per call site so it covers the SDK's own
 * requests too (`initialize`, `ping`), and so an SDK upgrade cannot drop it
 * without the fixture test noticing. A notification gets the method header
 * only; a response to a server request, or a body that is not one JSON-RPC
 * message, passes through untouched.
 */
export const withMcpRequestMetadata = (fetchImpl: McpFetch): McpFetch => ((input, init) => {
  const method = (init?.method ?? 'GET').toUpperCase()
  if (!init || method !== 'POST' || typeof init.body !== 'string') {
    return fetchImpl(input, init)
  }
  let message: Record<string, unknown> | null
  try {
    message = jsonObject(JSON.parse(init.body))
  } catch {
    return fetchImpl(input, init)
  }
  if (!message || typeof message.method !== 'string') return fetchImpl(input, init)

  const params = jsonObject(message.params) ?? {}
  const headers = new Headers(init.headers)
  headers.set('Mcp-Method', message.method)
  const name = addressedName(message.method, params)
  if (name) headers.set('Mcp-Name', name)
  if (!('id' in message)) return fetchImpl(input, { ...init, headers })

  const body = {
    ...message,
    params: {
      ...params,
      _meta: {
        ...jsonObject(params._meta),
        [PROTOCOL_VERSION_META_KEY]: MCP_REQUEST_PROTOCOL_VERSION,
        [CLIENT_CAPABILITIES_META_KEY]: MCP_CLIENT_CAPABILITIES,
      },
    },
  }
  return fetchImpl(input, { ...init, headers, body: JSON.stringify(body) })
}) as McpFetch

/**
 * Streamable-HTTP transport (the current spec). Caller-supplied headers are
 * merged into every outbound request via `requestInit.headers`. All requests go
 * through an SSRF-safe, IP-pinned fetch (see safeMcpFetch); a stateless
 * connection's are also stamped with the request metadata (see
 * withMcpRequestMetadata), and no other connection's are.
 */
export function createHttpTransport(spec: McpHttpSpec): StreamableHTTPClientTransport {
  const requestInit: RequestInit | undefined = spec.headers
    ? { headers: spec.headers }
    : undefined
  const fetchImpl = spec.fetchImpl ?? safeMcpFetch
  return new StreamableHTTPClientTransport(new URL(spec.url), {
    fetch: spec.statelessMcp === true ? withMcpRequestMetadata(fetchImpl) : fetchImpl,
    requestInit,
    reconnectionOptions: {
      // We do reconnection at the manager layer so the SDK's per-stream
      // retry is just a safety net; one immediate retry is enough.
      initialReconnectionDelay: 100,
      maxReconnectionDelay: 1_000,
      reconnectionDelayGrowFactor: 1.5,
      maxRetries: 1,
    },
  })
}
