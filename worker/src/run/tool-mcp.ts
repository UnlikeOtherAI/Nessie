import {
  McpClientManager,
  type McpToolResult,
} from '@nessie/mcp-client'
import {
  assertSafeUrl,
  type ResolveHost,
  freshTeamAuthority,
  recheckOriginalMcpExecution,
  assertOriginalMcpCredentialUse,
  type OriginalMcpCredentialUse,
  type OriginalMcpExecution,
} from '@nessie/runtime'
import { createOriginalTeamMcpFetch } from '@nessie/mcp-manage'
import type { McpTransportConfig } from '@nessie/schemas'

/**
 * MCP transport handler used by the universal worker dispatcher.
 *
 * Spec: `docs/external-tool-integration.md` §2/§4 and
 * `docs/plans/2026-05-16-mcp-universal-connector.md` §5 (worker dispatch).
 *
 * The dispatcher owns the `McpClientManager` lifetime and passes a
 * fully-resolved transport spec — including any auth headers/env minted from
 * the per-principal credential chain — into this helper. We open a one-shot
 * connection per call to keep the contract simple; pooling is a separate
 * concern that can land in a follow-up without breaking this surface.
 */

export type McpDispatchInput = {
  transport: McpTransportConfig
  toolName: string
  args: unknown
  /** Optional ms timeout for the `tools/call` round-trip. */
  timeoutMs?: number
  /** Caller-controlled abort signal (e.g. job cancellation). */
  abort?: AbortSignal
  /** Test seam for SSRF DNS resolution. Production uses system DNS. */
  resolveHost?: ResolveHost
  /** Injection seam for tests so the manager can be stubbed wholesale. */
  managerFactory?: () => McpClientManager
  originalExecution?: OriginalMcpExecution
  originalCredentialUse?: OriginalMcpCredentialUse
  /** Restricts the captured operation in addition to the mandatory original SDK proof. */
  revalidate?: () => Promise<void>
}

export type McpDispatchOutput = McpToolResult

const defaultManagerFactory = (): McpClientManager => new McpClientManager()

const assertTransportSafe = async (
  config: McpTransportConfig,
  resolveHost?: ResolveHost,
): Promise<void> => {
  switch (config.transport) {
    case 'stdio':
      throw new Error('MCP stdio transport is disabled for user-authored connectors')
    case 'http':
    case 'sse':
    case 'ws':
      await assertSafeUrl(config.url, { resolveHost })
      return
    default: {
      const _never: never = config
      void _never
    }
  }
}

const toConnectionSpec = (config: McpTransportConfig): Parameters<McpClientManager['open']>[0] => {
  switch (config.transport) {
    case 'stdio':
      return {
        transport: 'stdio',
        command: config.command,
        args: config.args ?? [],
        env: config.env,
      }
    case 'http':
      return { transport: 'http', url: config.url, headers: config.headers }
    case 'sse':
      return { transport: 'sse', url: config.url, headers: config.headers }
    case 'ws':
      throw new Error('ws transport is not yet supported by the MCP client')
    default: {
      const _never: never = config
      void _never
      throw new Error('Unsupported MCP transport')
    }
  }
}

export const runMcpTool = async (
  input: McpDispatchInput,
): Promise<McpDispatchOutput> => {
  const recheck = async () => {
    await freshTeamAuthority()
    if (input.originalExecution) await recheckOriginalMcpExecution(input.originalExecution)
    if (input.originalCredentialUse) await assertOriginalMcpCredentialUse(input.originalCredentialUse)
    await input.revalidate?.()
  }
  await recheck()
  await assertTransportSafe(input.transport, input.resolveHost)
  await recheck()
  const guardedFetch = await createOriginalTeamMcpFetch({
    resolveHost: input.resolveHost, originalExecution: input.originalExecution,
    originalCredentialUse: input.originalCredentialUse,
    revalidate: input.revalidate,
  })
  const manager = (input.managerFactory ?? defaultManagerFactory)()
  let connectionId: Awaited<ReturnType<McpClientManager['open']>> | null = null
  try {
    const spec = toConnectionSpec(input.transport)
    await recheck()
    connectionId = await manager.open(spec.transport === 'stdio' ? spec : { ...spec, fetchImpl: guardedFetch })
    await recheck()
    const result = await manager.callTool(connectionId, input.toolName, input.args, {
      timeoutMs: input.timeoutMs,
      abort: input.abort,
    })
    await recheck()
    return result
  } finally {
    if (connectionId) {
      await manager.close(connectionId).catch(() => undefined)
    }
    await manager.closeAll().catch(() => undefined)
    await recheck()
  }
}
