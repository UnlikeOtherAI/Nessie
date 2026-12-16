import { captureMcpFault } from './faults.js'
import { captureNodeFault } from '@nessie/error-reporting/node'
import { randomUUID } from 'node:crypto'

import { McpConnection } from './client.js'
import { McpNotConnectedError } from './errors.js'
import type {
  McpConnectionId,
  McpContentDiscovery,
  McpConnectionSpec,
  McpConnectionState,
  McpEventCallback,
  McpEventName,
  McpHealth,
  McpManagerEvent,
  McpPromptGet,
  McpResourceRead,
  McpServerCapabilities,
  McpTask,
  McpToolCallContinuation,
  McpToolDescriptor,
  McpToolList,
  McpToolResult,
  Unsubscribe,
} from './types.js'

type CallOptions = { timeoutMs?: number; abort?: AbortSignal }

type ListenerSet = {
  state: Set<McpEventCallback<'state'>>
  error: Set<McpEventCallback<'error'>>
  notification: Set<McpEventCallback<'notification'>>
}

/**
 * Universal MCP client. One instance per process is plenty — open as many
 * connections through it as you need.
 *
 * Lifecycle: `open(spec)` returns a branded id; the id is the only thing the
 * caller ever uses afterwards. Closing is idempotent.
 *
 * No DB, no Nessie-internal types, no credential resolution — pass resolved
 * headers/env in the spec and that's it.
 */
export class McpClientManager {
  private readonly connections = new Map<McpConnectionId, McpConnection>()

  private readonly listeners: ListenerSet = {
    state: new Set(),
    error: new Set(),
    notification: new Set(),
  }

  async open(spec: McpConnectionSpec, signal?: AbortSignal): Promise<McpConnectionId> {
    const id = randomUUID() as McpConnectionId
    const conn = new McpConnection(id, spec, {
      onState: (state) => this.emitState(id, state),
      onError: (error) => this.emitError(id, error),
      onReconnectExhausted: () => {
        captureNodeFault(new Error('MCP reconnect retries exhausted'), {
          component: 'mcp-client', phase: 'reconnect', faultCode: 'connection_lost',
        })
      },
      onNotification: (method, params) => this.emitNotification(id, method, params),
    })
    this.connections.set(id, conn)
    try {
      await conn.open(signal)
    } catch (err) {
      this.connections.delete(id)
      await conn.close().catch((error: unknown) => {
        captureMcpFault(error, 'connect', 'failed_connection_cleanup_failed')
      })
      throw err
    }
    return id
  }

  async close(id: McpConnectionId): Promise<void> {
    const conn = this.connections.get(id)
    if (!conn) return
    this.connections.delete(id)
    await conn.close()
  }

  async listTools(
    id: McpConnectionId,
    opts?: { timeoutMs?: number; abort?: AbortSignal },
  ): Promise<McpToolDescriptor[]> {
    return this.requireConnection(id).listTools(false, opts)
  }

  /**
   * What this server advertised at handshake, or `null` if it advertised
   * nothing. Synchronous — the answer costs no round trip, which is what lets a
   * caller use it as a gate before sending a listing the server never offered.
   * See `McpConnection.serverCapabilities`.
   */
  serverCapabilities(id: McpConnectionId): McpServerCapabilities | null {
    return this.requireConnection(id).serverCapabilities()
  }

  /**
   * `resources/list`, one page. Only meaningful when `serverCapabilities()`
   * says the server offers resources at all.
   */
  async listResources(
    id: McpConnectionId,
    opts?: { timeoutMs?: number; abort?: AbortSignal },
  ): Promise<unknown[]> {
    return this.requireConnection(id).listResources(opts)
  }

  /** `prompts/list`, one page. See `listResources`. */
  async listPrompts(
    id: McpConnectionId,
    opts?: { timeoutMs?: number; abort?: AbortSignal },
  ): Promise<unknown[]> {
    return this.requireConnection(id).listPrompts(opts)
  }

  /** All resource-template metadata pages, bounded independently from ordinary count discovery. */
  async listResourceTemplates(id: McpConnectionId, opts?: CallOptions): Promise<unknown[]> {
    return this.requireConnection(id).listResourceTemplates(opts)
  }

  /** Force a fresh `tools/list` round-trip, bypassing the discovery cache. */
  async refresh(
    id: McpConnectionId,
    opts?: { timeoutMs?: number; abort?: AbortSignal },
  ): Promise<McpToolDescriptor[]> {
    return this.requireConnection(id).listTools(true, opts)
  }

  /**
   * A fresh `tools/list` with the result's own `_meta` (a server's list
   * version, e.g. DeepCRM's etag). Also refreshes the discovery cache.
   */
  async listToolsWithMeta(id: McpConnectionId, opts?: CallOptions): Promise<McpToolList> {
    return this.requireConnection(id).listToolsWithMeta(opts)
  }

  /** A privileged reviewer explicitly requests every advertised metadata page. */
  async discoverCompleteMetadata(id: McpConnectionId, opts?: CallOptions): Promise<McpContentDiscovery> {
    return this.requireConnection(id).discoverCompleteMetadata(opts)
  }

  /**
   * `tools/call`. With `continuation`, the MRTR retry of an `input_required`
   * answer: `inputResponses` and the echoed `requestState` ride beside
   * `arguments` (MCP 2026-07-28).
   */
  async callTool(
    id: McpConnectionId,
    name: string,
    args: unknown,
    opts?: CallOptions & { continuation?: McpToolCallContinuation; meta?: Record<string, unknown> },
  ): Promise<McpToolResult> {
    return this.requireConnection(id).callTool(name, args, opts)
  }

  /** `tasks/get` — the state of a Task a tool call started. */
  async getTask(id: McpConnectionId, taskId: string, opts?: CallOptions): Promise<McpTask> {
    return this.requireConnection(id).getTask(taskId, opts)
  }

  /** `tasks/result` — the finished Task's original tool result. */
  async getTaskResult(id: McpConnectionId, taskId: string, opts?: CallOptions): Promise<McpToolResult> {
    return this.requireConnection(id).getTaskResult(taskId, opts)
  }

  /** `tasks/cancel` — ask the server to stop a Task. */
  async cancelTask(id: McpConnectionId, taskId: string, opts?: CallOptions): Promise<McpTask> {
    return this.requireConnection(id).cancelTask(taskId, opts)
  }

  /** `resources/read` for one URI. */
  async readResource(id: McpConnectionId, uri: string, opts?: CallOptions): Promise<McpResourceRead> {
    return this.requireConnection(id).readResource(uri, opts)
  }

  /** `prompts/get` for one prompt. */
  async getPrompt(
    id: McpConnectionId,
    name: string,
    args?: Record<string, string>,
    opts?: CallOptions,
  ): Promise<McpPromptGet> {
    return this.requireConnection(id).getPrompt(name, args, opts)
  }

  async health(id: McpConnectionId): Promise<McpHealth> {
    return this.requireConnection(id).health()
  }

  /**
   * Attempt to reconnect an existing connection after a transport drop.
   * Resolves to `true` once the connection is ready again, or `false` once the
   * backoff budget is exhausted and the connection is left in `failed` state.
   */
  async reconnect(id: McpConnectionId): Promise<boolean> {
    return this.requireConnection(id).reconnect()
  }

  on<E extends McpEventName>(event: E, cb: McpEventCallback<E>): Unsubscribe {
    const bucket = this.listeners[event] as unknown as Set<McpEventCallback<E>>
    bucket.add(cb)
    return () => {
      bucket.delete(cb)
    }
  }

  /** Close every open connection. Used at process shutdown. */
  async closeAll(): Promise<void> {
    const ids = Array.from(this.connections.keys())
    await Promise.all(ids.map((id) => this.close(id)))
  }

  private requireConnection(id: McpConnectionId): McpConnection {
    const conn = this.connections.get(id)
    if (!conn) {
      throw new McpNotConnectedError(`unknown mcp connection: ${id}`)
    }
    return conn
  }

  private emitState(id: McpConnectionId, state: McpConnectionState): void {
    const event: McpManagerEvent = { type: 'state', id, state }
    for (const cb of this.listeners.state) cb(event)
  }

  private emitError(id: McpConnectionId, error: Error): void {
    const event: McpManagerEvent = { type: 'error', id, error }
    for (const cb of this.listeners.error) cb(event)
  }

  private emitNotification(id: McpConnectionId, method: string, params: unknown): void {
    const event: McpManagerEvent = { type: 'notification', id, method, params }
    for (const cb of this.listeners.notification) cb(event)
  }
}
