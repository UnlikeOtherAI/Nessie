/**
 * Public types for `@nessie/mcp-client`.
 *
 * The manager is transport-and-protocol only: it accepts a fully-resolved
 * connection spec (including any headers/env the caller wants to inject) and
 * returns branded connection ids that the caller then uses to invoke MCP
 * operations.  Credential resolution lives entirely outside this package.
 */

declare const McpConnectionIdBrand: unique symbol

/**
 * Opaque, branded identifier for an open MCP connection. Treat as a string
 * everywhere outside of this package; never construct manually.
 */
export type McpConnectionId = string & { readonly [McpConnectionIdBrand]: true }

/** Stdio transport — spawns the given executable as a child process. */
export type McpStdioSpec = {
  transport: 'stdio'
  command: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
}

/** Streamable-HTTP transport — newest MCP transport (POST + SSE on one URL). */
export type McpHttpSpec = {
  transport: 'http'
  url: string
  headers?: Record<string, string>
  /**
   * Override the outbound transport. Defaults to the SSRF-safe, IP-pinned
   * fetch, which is what every production caller wants. Tests that talk to a
   * controlled loopback fixture pass the platform fetch instead, since the
   * guard blocks private addresses by design.
   */
  fetchImpl?: typeof globalThis.fetch
  /**
   * Speak to a stateless MCP 2026-07-28 server (DeepCRM): declare the
   * `elicitation` capability and stamp every POST with the request `_meta`
   * and the `Mcp-Method`/`Mcp-Name` headers. Off by default, and off for every
   * other connector: a server that elicits mid-call must never be told this
   * client can answer, and nothing else it receives changes.
   */
  statelessMcp?: boolean
}

/** Legacy SSE transport — separate GET (SSE) + POST endpoint. */
export type McpSseSpec = {
  transport: 'sse'
  url: string
  headers?: Record<string, string>
  /** See `McpHttpSpec.fetchImpl`. */
  fetchImpl?: typeof globalThis.fetch
}

/**
 * Discriminated union over all transports supported by this client. New
 * transports should land here first — never add transport flags out-of-band.
 */
export type McpConnectionSpec = McpStdioSpec | McpHttpSpec | McpSseSpec

/** Output shape of `tools/list` after normalisation. */
export type McpToolDescriptor = {
  name: string
  title?: string
  description?: string
  inputSchema: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  annotations?: Record<string, unknown>
  /**
   * The tool's own `_meta` (MCP `Tool._meta`), verbatim. Vendor keys such as
   * DeepCRM's `live.deepcrm/group` ride here. Deliberately outside
   * `fingerprintMcpToolDescriptor`: a relabelled group is not a changed tool.
   */
  meta?: Record<string, unknown>
}

/**
 * One fresh `tools/list` page with the result-level `_meta` the descriptors
 * alone drop — where a server states the list's own version (DeepCRM's
 * `live.deepcrm/etag`).
 */
export type McpToolList = {
  tools: McpToolDescriptor[]
  meta?: Record<string, unknown>
}

/** Explicit review discovery: whole advertised listings, never resource contents or prompt invocations. */
export type McpContentDiscovery = {
  tools: McpToolDescriptor[]; resources: unknown[]; resourceTemplates: unknown[]; prompts: unknown[];
  complete: boolean; error: string | null;
}

/** One `elicitation/create` request inside an MRTR `input_required` answer. */
export type McpElicitationRequest = {
  method: 'elicitation/create'
  params: Record<string, unknown>
}

/**
 * The MRTR continuation of a `tools/call` (MCP 2026-07-28): the answers keyed
 * like the server's `inputRequests`, and its opaque `requestState` echoed
 * verbatim. Sent as params-level siblings of `arguments`, never inside them.
 */
export type McpToolCallContinuation = {
  inputResponses: Record<string, unknown>
  requestState: string
}

/** An SDK Task as `tasks/get` and `tasks/cancel` answer it. */
export type McpTask = {
  taskId: string
  status: 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled'
  ttl: number | null
  createdAt: string
  lastUpdatedAt: string
  pollInterval?: number
  statusMessage?: string
}

/** `resources/read`, normalised: the contents array and the result `_meta`. */
export type McpResourceRead = {
  contents: Array<Record<string, unknown>>
  meta?: Record<string, unknown>
}

/** `prompts/get`, normalised. */
export type McpPromptGet = {
  description?: string
  messages: Array<Record<string, unknown>>
  meta?: Record<string, unknown>
}

/**
 * What the server advertised about itself in the `initialize` handshake,
 * reduced to the only question a caller can act on: does this listing exist at
 * all.
 *
 * MCP advertises by presence — `{ resources: {} }` means supported, an absent
 * key means not — and that convention is the SDK's to know, not every caller's.
 * A `null` capability set (see `McpClientManager.serverCapabilities`) means the
 * handshake produced no advertisement, which is an absence of knowledge and
 * never a claim that the server offers nothing.
 */
export type McpServerCapabilities = {
  tools: boolean
  resources: boolean
  prompts: boolean
}

/** Output shape of `tools/call` after normalisation. */
export type McpToolResult = {
  isError: boolean
  /** Raw content array from the MCP server, unmodified. */
  content: unknown[]
  /** Tool-defined structured result, if the server returned one. */
  structuredContent?: Record<string, unknown>
  /** MCP 2026-07-28 MRTR: `complete` (or absent) or `input_required`. */
  resultType?: 'complete' | 'input_required'
  /** Present only with `input_required`: `elicitation/create` requests keyed by name. */
  inputRequests?: Record<string, McpElicitationRequest>
  /** Present only with `input_required`: opaque, echoed verbatim on the continuation. */
  requestState?: string
}

/**
 * Lifecycle state for a connection. Mirrors what `health()` returns. We do
 * NOT silently keep a dead pin alive — `failed` is terminal once the backoff
 * budget is exhausted; the caller must `open()` a new connection to recover.
 */
export type McpConnectionState =
  | 'connecting'
  | 'ready'
  | 'reconnecting'
  | 'closed'
  | 'failed'

export type McpHealth = {
  id: McpConnectionId
  state: McpConnectionState
  /** Result of the most recent ping, if one has been issued. */
  lastPingOk: boolean | null
  lastPingAt: number | null
  consecutiveFailures: number
}

/** Subscribable lifecycle events emitted by `McpClientManager.on(...)`. */
export type McpManagerEvent =
  | { type: 'state'; id: McpConnectionId; state: McpConnectionState }
  | { type: 'error'; id: McpConnectionId; error: Error }
  | { type: 'notification'; id: McpConnectionId; method: string; params: unknown }

export type McpEventName = McpManagerEvent['type']

export type McpEventCallback<E extends McpEventName> = (
  event: Extract<McpManagerEvent, { type: E }>,
) => void

export type Unsubscribe = () => void
