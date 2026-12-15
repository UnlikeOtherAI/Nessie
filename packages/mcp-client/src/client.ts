import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  CancelTaskResultSchema,
  GetTaskPayloadResultSchema,
  GetTaskResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { Backoff, sleep } from './backoff.js'
import { DiscoveryCache, normaliseTools } from './discovery.js'
import {
  McpAuthError,
  McpNotConnectedError,
  McpProtocolError,
  McpTimeoutError,
  McpTransportError,
  classifyError,
} from './errors.js'
import {
  normaliseCallResult,
  normalisePromptGet,
  normaliseResourceRead,
  normaliseTask,
  resultMeta,
} from './results.js'
import { createHttpTransport, MCP_CLIENT_CAPABILITIES } from './transport/http.js'
import { createSseTransport } from './transport/sse.js'
import { createStdioTransport } from './transport/stdio.js'
import type {
  McpConnectionId,
  McpConnectionSpec,
  McpConnectionState,
  McpHealth,
  McpPromptGet,
  McpResourceRead,
  McpServerCapabilities,
  McpTask,
  McpToolCallContinuation,
  McpToolDescriptor,
  McpToolList,
  McpToolResult,
} from './types.js'

const CLIENT_NAME = '@nessie/mcp-client'
const CLIENT_VERSION = '0.0.0'

const DEFAULT_CALL_TIMEOUT_MS = 30_000
const DEFAULT_LIST_TIMEOUT_MS = 30_000

type CallOptions = { timeoutMs?: number; abort?: AbortSignal }

export type ConnectionListener = {
  onState: (state: McpConnectionState) => void
  onError: (err: Error) => void
  onReconnectExhausted?: () => void
  onNotification: (method: string, params: unknown) => void
}

/**
 * Single MCP connection. Wraps the official `Client`, owns its transport, and
 * exposes only the operations the manager needs. All public surface goes
 * through the manager — this class is intentionally not exported from the
 * package barrel.
 */
export class McpConnection {
  private client: Client | null = null

  private state: McpConnectionState = 'connecting'

  private lastPingOk: boolean | null = null

  private lastPingAt: number | null = null

  private consecutiveFailures = 0

  private readonly backoff = new Backoff()

  private readonly cache = new DiscoveryCache()

  constructor(
    public readonly id: McpConnectionId,
    private readonly spec: McpConnectionSpec,
    private readonly listener: ConnectionListener,
  ) {}

  /** Establish the initial connection. Errors are re-thrown classified. */
  async open(): Promise<void> {
    this.setState('connecting')
    try {
      await this.connectOnce()
      this.setState('ready')
      this.backoff.reset()
      this.consecutiveFailures = 0
    } catch (err) {
      this.setState('failed')
      throw classifyError(err)
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      try {
        await this.client.close()
      } catch {
        // best-effort close; the transport may already be torn down
      }
    }
    this.client = null
    this.cache.clear()
    this.setState('closed')
  }

  async listTools(
    refresh = false,
    opts: { timeoutMs?: number; abort?: AbortSignal } = {},
  ): Promise<McpToolDescriptor[]> {
    const client = this.requireClient()
    const timeoutMs = opts.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS
    const abort = opts.abort

    if (abort?.aborted) throw classifyError(abort.reason ?? new Error('aborted'))

    if (!refresh) {
      const cached = this.cache.get(this.id)
      if (cached) return cached
    }
    return (await this.fetchToolList(client, timeoutMs, abort)).tools
  }

  /**
   * A fresh `tools/list` with the result-level `_meta` beside the descriptors
   * — where a server states the list's own version (DeepCRM's etag). Always a
   * round trip; the descriptors also refresh the discovery cache.
   */
  async listToolsWithMeta(opts: CallOptions = {}): Promise<McpToolList> {
    const client = this.requireClient()
    if (opts.abort?.aborted) throw classifyError(opts.abort.reason ?? new Error('aborted'))
    return this.fetchToolList(client, opts.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS, opts.abort)
  }

  private async fetchToolList(
    client: Client,
    timeoutMs: number,
    abort: AbortSignal | undefined,
  ): Promise<McpToolList> {
    try {
      const raw = await this.withTimeoutAndAbort(
        (signal) => client.listTools(undefined, { signal, timeout: timeoutMs }),
        timeoutMs,
        abort,
        'tools/list',
      )
      const tools = normaliseTools(raw)
      this.cache.set(this.id, tools)
      const meta = resultMeta(raw)
      return meta ? { tools, meta } : { tools }
    } catch (err) {
      throw classifyError(err)
    }
  }

  /**
   * What the server advertised in its `initialize` response, or `null` when it
   * advertised nothing at all.
   *
   * Synchronous, because the answer is already in hand from the handshake — and
   * that is what makes it usable as a *gate*: `resources/list` against a server
   * that never offered `resources` is a method it does not implement, and the
   * well-behaved answer is a JSON-RPC error. Asking a server what it can do
   * must not be the thing that makes it look broken.
   */
  serverCapabilities(): McpServerCapabilities | null {
    const advertised = this.requireClient().getServerCapabilities()
    if (!advertised) return null
    return {
      tools: advertised.tools !== undefined,
      resources: advertised.resources !== undefined,
      prompts: advertised.prompts !== undefined,
    }
  }

  /**
   * `resources/list`, one page — the same single round trip `listTools` makes.
   * Uncached on purpose: these are read once per capability discovery, so a
   * cache would only ever serve a stale count.
   */
  async listResources(
    opts: { timeoutMs?: number; abort?: AbortSignal } = {},
  ): Promise<unknown[]> {
    return this.listCollection(
      'resources/list',
      (client, signal, timeout) => client.listResources(undefined, { signal, timeout }),
      (page) => page.resources,
      opts,
    )
  }

  /** `prompts/list`, one page. See `listResources`. */
  async listPrompts(
    opts: { timeoutMs?: number; abort?: AbortSignal } = {},
  ): Promise<unknown[]> {
    return this.listCollection(
      'prompts/list',
      (client, signal, timeout) => client.listPrompts(undefined, { signal, timeout }),
      (page) => page.prompts,
      opts,
    )
  }

  refresh(): void {
    this.cache.invalidate(this.id)
  }

  async callTool(
    name: string,
    args: unknown,
    opts: CallOptions & { continuation?: McpToolCallContinuation } = {},
  ): Promise<McpToolResult> {
    const client = this.requireClient()
    const timeoutMs = opts.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
    const abort = opts.abort

    if (abort?.aborted) throw classifyError(abort.reason ?? new Error('aborted'))

    const params: {
      name: string
      arguments?: Record<string, unknown>
      inputResponses?: Record<string, unknown>
      requestState?: string
    } = { name }
    if (args !== undefined && args !== null) {
      if (typeof args !== 'object') {
        throw classifyError(new Error('tool arguments must be an object or undefined'))
      }
      params.arguments = args as Record<string, unknown>
    }
    // MRTR (MCP 2026-07-28): the answers and the echoed state are siblings of
    // `arguments`, never inside them — the server hashes `arguments` alone.
    if (opts.continuation) {
      params.inputResponses = opts.continuation.inputResponses
      params.requestState = opts.continuation.requestState
    }

    try {
      const result = await this.withTimeoutAndAbort(
        (signal) => client.callTool(params, undefined, { signal, timeout: timeoutMs }),
        timeoutMs,
        abort,
        'tool call',
      )
      return normaliseCallResult(result)
    } catch (err) {
      throw classifyError(err)
    }
  }

  /** `tasks/get`: the current state of a Task the server started. */
  async getTask(taskId: string, opts: CallOptions = {}): Promise<McpTask> {
    const raw = await this.sendRequest(
      'tasks/get',
      (client, signal, timeout) =>
        client.request({ method: 'tasks/get', params: { taskId } }, GetTaskResultSchema, { signal, timeout }),
      opts,
    )
    return normaliseTask(raw)
  }

  /** `tasks/result`: the finished Task's original `tools/call` result. */
  async getTaskResult(taskId: string, opts: CallOptions = {}): Promise<McpToolResult> {
    const raw = await this.sendRequest(
      'tasks/result',
      (client, signal, timeout) =>
        client.request({ method: 'tasks/result', params: { taskId } }, GetTaskPayloadResultSchema, {
          signal, timeout,
        }),
      opts,
    )
    return normaliseCallResult(raw)
  }

  /** `tasks/cancel`: ask the server to stop a Task; answers its state. */
  async cancelTask(taskId: string, opts: CallOptions = {}): Promise<McpTask> {
    const raw = await this.sendRequest(
      'tasks/cancel',
      (client, signal, timeout) =>
        client.request({ method: 'tasks/cancel', params: { taskId } }, CancelTaskResultSchema, {
          signal, timeout,
        }),
      opts,
    )
    return normaliseTask(raw)
  }

  /** `resources/read` for one URI. */
  async readResource(uri: string, opts: CallOptions = {}): Promise<McpResourceRead> {
    const raw = await this.sendRequest(
      'resources/read',
      (client, signal, timeout) => client.readResource({ uri }, { signal, timeout }),
      opts,
    )
    return normaliseResourceRead(raw)
  }

  /** `prompts/get` for one prompt, with optional string arguments. */
  async getPrompt(
    name: string,
    args: Record<string, string> | undefined,
    opts: CallOptions = {},
  ): Promise<McpPromptGet> {
    const raw = await this.sendRequest(
      'prompts/get',
      (client, signal, timeout) =>
        client.getPrompt(args ? { name, arguments: args } : { name }, { signal, timeout }),
      opts,
    )
    return normalisePromptGet(raw)
  }

  async health(): Promise<McpHealth> {
    if (this.client && this.state === 'ready') {
      try {
        await this.client.ping()
        this.lastPingOk = true
        this.lastPingAt = Date.now()
        this.consecutiveFailures = 0
      } catch {
        this.lastPingOk = false
        this.lastPingAt = Date.now()
        this.consecutiveFailures += 1
      }
    }
    return {
      id: this.id,
      state: this.state,
      lastPingOk: this.lastPingOk,
      lastPingAt: this.lastPingAt,
      consecutiveFailures: this.consecutiveFailures,
    }
  }

  /**
   * Attempt to reconnect using exponential backoff. Resolves to `true` once
   * the connection is ready again, or `false` once the budget is exhausted.
   * The connection state is updated as we go so callers (and listeners)
   * observe the lifecycle.
   */
  async reconnect(): Promise<boolean> {
    this.setState('reconnecting')
    // Tear down the previous client before we start dialing again so its
    // transport doesn't leak open sockets / file descriptors across attempts.
    if (this.client) {
      try {
        await this.client.close()
      } catch {
        // already dead — fine
      }
      this.client = null
    }
    let lastError: Error | undefined
    while (true) {
      const delay = this.backoff.nextDelay()
      if (delay === null) {
        this.setState('failed')
        if (!(lastError instanceof McpAuthError)) this.listener.onReconnectExhausted?.()
        return false
      }
      try {
        await sleep(delay)
        await this.connectOnce()
        this.setState('ready')
        // The reconnected server may expose a different tool surface (restart,
        // version bump). Drop the stale entry so the next listTools() refetches.
        this.cache.invalidate(this.id)
        this.backoff.reset()
        this.consecutiveFailures = 0
        return true
      } catch (err) {
        lastError = classifyError(err)
        this.consecutiveFailures += 1
        this.listener.onError(lastError)
      }
    }
  }

  private requireClient(): Client {
    if (!this.client || this.state === 'closed' || this.state === 'failed') {
      throw new McpNotConnectedError(`mcp connection ${this.id} is not connected`)
    }
    return this.client
  }

  private setState(state: McpConnectionState): void {
    if (this.state === state) return
    this.state = state
    this.listener.onState(state)
  }

  private async connectOnce(): Promise<void> {
    const transport = this.buildTransport()
    // Only a stateless connection declares a capability; every other one
    // opens exactly as it always has.
    const stateless = this.spec.transport === 'http' && this.spec.statelessMcp === true
    const client = new Client(
      { name: CLIENT_NAME, version: CLIENT_VERSION },
      stateless ? { capabilities: MCP_CLIENT_CAPABILITIES } : undefined,
    )
    transport.onclose = (): void => {
      // Surface unexpected closes so the manager can decide to reconnect.
      if (this.state !== 'closed' && this.state !== 'failed') {
        this.listener.onError(new McpTransportError(`transport for ${this.id} closed`))
        this.setState('reconnecting')
      }
    }
    transport.onerror = (err: Error): void => {
      this.listener.onError(classifyError(err))
    }
    transport.onmessage = (msg: unknown): void => {
      if (
        msg
        && typeof msg === 'object'
        && 'method' in msg
        && !('id' in msg)
      ) {
        const m = msg as { method: string; params?: unknown }
        this.listener.onNotification(m.method, m.params)
      }
    }
    await client.connect(transport)
    this.client = client
  }

  private buildTransport(): Transport {
    switch (this.spec.transport) {
      case 'stdio':
        return createStdioTransport(this.spec)
      case 'http':
        return createHttpTransport(this.spec)
      case 'sse':
        return createSseTransport(this.spec)
      default: {
        // Exhaustiveness; the type system already forbids other tags.
        const _exhaustive: never = this.spec
        return _exhaustive
      }
    }
  }

  /**
   * The shared body of `resources/list` and `prompts/list`: the same timeout,
   * abort and error classification `listTools` gets, so a caller branching on
   * `McpError.kind` reads all three listings the same way.
   */
  private async listCollection(
    operation: string,
    send: (
      client: Client,
      signal: AbortSignal,
      timeoutMs: number,
    ) => Promise<Record<string, unknown>>,
    pick: (page: Record<string, unknown>) => unknown,
    opts: { timeoutMs?: number; abort?: AbortSignal },
  ): Promise<unknown[]> {
    const client = this.requireClient()
    const timeoutMs = opts.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS
    const abort = opts.abort

    if (abort?.aborted) throw classifyError(abort.reason ?? new Error('aborted'))

    let entries: unknown
    try {
      entries = pick(
        await this.withTimeoutAndAbort(
          (signal) => send(client, signal, timeoutMs),
          timeoutMs,
          abort,
          operation,
        ),
      )
    } catch (err) {
      throw classifyError(err)
    }
    // A malformed page is not an empty one: answering `[]` here would turn "the
    // server did not answer the question" into a confident zero.
    if (!Array.isArray(entries)) {
      throw new McpProtocolError(`${operation} response was not an array`)
    }
    return entries
  }

  /**
   * One request with the timeout, abort and error classification every other
   * operation gets, so a caller branching on `McpError.kind` reads them alike.
   */
  private async sendRequest<T>(
    operation: string,
    send: (client: Client, signal: AbortSignal, timeoutMs: number) => Promise<T>,
    opts: CallOptions,
  ): Promise<T> {
    const client = this.requireClient()
    const timeoutMs = opts.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
    if (opts.abort?.aborted) throw classifyError(opts.abort.reason ?? new Error('aborted'))
    try {
      return await this.withTimeoutAndAbort(
        (signal) => send(client, signal, timeoutMs),
        timeoutMs,
        opts.abort,
        operation,
      )
    } catch (err) {
      throw classifyError(err)
    }
  }

  private async withTimeoutAndAbort<T>(
    body: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    abort?: AbortSignal,
    operation = 'mcp operation',
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new McpTimeoutError(`${operation} timed out after ${timeoutMs}ms`, timeoutMs)),
      timeoutMs,
    )
    const onUserAbort = (): void => {
      controller.abort(abort?.reason ?? new Error('aborted by caller'))
    }
    if (abort) abort.addEventListener('abort', onUserAbort, { once: true })
    try {
      return await body(controller.signal)
    } finally {
      clearTimeout(timer)
      if (abort) abort.removeEventListener('abort', onUserAbort)
    }
  }
}
