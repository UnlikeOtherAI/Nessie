import {
  boundCodingSessionTools, callCodingSessionTool, type CodingSessionToolGateway,
} from '@nessie/executor-manage/coding-session-tools'
import type { CatalogOperation } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { AgenticToolResult } from './tool-types.js'

/** Call with the run's current explicit grants, never a model-supplied allowlist. */
export const codingSessionCatalogOperations = (
  gateway: CodingSessionToolGateway | undefined,
  grantedToolIds: ReadonlySet<string>, grantedScopes: ReadonlySet<string>,
): CatalogOperation[] => boundCodingSessionTools(gateway)
  .filter(entry => grantedToolIds.has(entry.operation.name) && entry.scopes.some(scope => grantedScopes.has(scope)))
  .map(({ operation, description, inputSchema, scope }) => ({
    capabilityId: 'coding-sessions', capabilityLabel: 'Coding sessions',
    capabilityBrief: 'Read and direct admitted coding sessions on paired computers. '
      + 'T3, native Codex and native Claude keep separate identities and authority.',
    groupId: operation.receipt === 'conditional-refresh' ? 't3-workspace'
      : scope === 'coding_sessions_read' ? 't3-read' : 't3-execute',
    groupLabel: operation.receipt === 'conditional-refresh' ? 'Read or refresh workspace references'
      : scope === 'coding_sessions_read' ? 'Read T3 sessions' : 'Direct T3 sessions',
    summary: operation.command ?? operation.method,
    descriptor: { toolName: operation.name, description, inputSchema: { ...inputSchema, type: 'object' } },
  }))

/** The normal worker grant dispatcher must re-read grants before calling this. */
export const executeCodingSessionCatalogTool = async (input: {
  gateway: CodingSessionToolGateway | undefined
  actor: AuthorizedActionContext
  grantedToolIds: ReadonlySet<string>
  grantedScopes: ReadonlySet<string>
  name: string
  args: unknown
  signal?: AbortSignal
}): Promise<AgenticToolResult> => {
  if (!input.grantedToolIds.has(input.name)) return {
    inputSummary: 'Coding session operation', output: 'CODING_SESSION_TOOL_NOT_GRANTED', success: false,
  }
  const reply = await callCodingSessionTool(input.gateway, input.actor, input.name, input.args,
    { grantedScopes: input.grantedScopes, ...(input.signal ? { signal: input.signal } : {}) })
  return { inputSummary: 'Coding session operation',
    output: reply.content.map(content => content.text).join('\n'), success: !reply.isError }
}
