import type { AuthorizedActionContext } from '@nessie/schemas'
export { consumeCodingSessionActorGrant, readCodingSessionActorGrantStatus,
  type CodingSessionActorGrantInput } from './coding-session-actor-grants.js'
import {
  decodeExecutorT3ToolInput, executorT3ToolInputSchema, executorT3ToolOperations,
  executorT3RpcInputPolicy,
  type ExecutorT3ToolOperation, type ExecutorT3ToolRequest,
} from '@nessie/schemas/t3-session'

export type CodingSessionToolScope = 'coding_sessions_read' | 'coding_sessions_execute'

export type CodingSessionToolResult = {
  content: { type: 'text'; text: string }[]
  isError: boolean
}

/** Both surfaces enforce the same finite result ceiling. Oversize is never success. */
export const boundedCodingSessionToolResult = (value: unknown, commandId?: string): CodingSessionToolResult => {
  if (typeof value === 'object' && value !== null && 'isError' in value && 'content' in value
    && typeof value.isError === 'boolean' && Array.isArray(value.content) && value.content.length <= 8
    && value.content.every(part => typeof part === 'object' && part !== null
      && part.type === 'text' && typeof part.text === 'string' && part.text.length <= 131_072)) {
    const normalized = { isError: value.isError,
      content: value.content.map((part: { text: string }) => ({ type: 'text' as const, text: part.text })) }
    if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') <= 131_072) return normalized
  }
  return { content: [{ type: 'text', text: JSON.stringify({
    error: 'CODING_SESSION_RESULT_UNAVAILABLE', outcome: 'unknown', commandId: commandId ?? null,
    retry: 'reconcile_same_command',
  }) }], isError: true }
}

/**
 * Integration contract for the canonical gateway, not an authority producer.
 * The gateway must re-admit the actor, selected team, every original target and
 * current custody at dispatch/replay/resource-read, including the decoded input
 * policy's mutation admission and durable receipt. These adapters grant none
 * of those rights. The root-exported createT3CodingSessionToolGateway binds
 * supported finite reads and launchThread to the production broker; streams
 * remain unbound. Every launch first reconciles persisted attempts; only an
 * unrecorded attempt can enter the broker's atomic first-dispatch guard.
 */
export interface CodingSessionToolGateway {
  /** Bound finite implementations/projectors, never ledger rows or a snapshot of actor entitlement. */
  readonly boundTools: ReadonlySet<string>
  execute(
    actor: AuthorizedActionContext,
    operation: ExecutorT3ToolOperation,
    request: ExecutorT3ToolRequest,
    options: { signal?: AbortSignal },
  ): Promise<CodingSessionToolResult>
}

const result = (error: string): CodingSessionToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error }) }], isError: true,
})

export const codingSessionToolScope = (
  operation: ExecutorT3ToolOperation, request?: ExecutorT3ToolRequest,
): CodingSessionToolScope => (request ? executorT3RpcInputPolicy(request).receipt : operation.receipt) === 'none'
  ? 'coding_sessions_read' : 'coding_sessions_execute'

/** Possible scopes for discovery; dispatch checks the exact decoded input again. */
export const codingSessionToolScopes = (operation: ExecutorT3ToolOperation): readonly CodingSessionToolScope[] =>
  operation.receipt === 'conditional-refresh'
    ? ['coding_sessions_read', 'coding_sessions_execute'] : [codingSessionToolScope(operation)]

export const codingSessionToolDescription = (operation: ExecutorT3ToolOperation): string =>
  `T3 ${operation.command ?? operation.method}. Uses the original source identifiers and input codec. `
  + (operation.kind === 'stream'
    ? 'Returns a bounded, authorized resource handle; cancelling observation does not stop the provider. '
    : 'Returns the canonical finite result and its operation evidence. ')
  + (operation.receipt === 'conditional-refresh'
    ? 'Omitted/false refresh needs read permission; refresh=true needs execution permission and a durable commandId. '
    : operation.receipt === 'none'
    ? 'Read entitlement is checked on every call. '
    : 'Retain commandId on retry; unknown delivery is not permission to start a replacement operation. ')
  + (operation.method === 'orchestration.launchThread'
    ? 'Repeat the exact original input and commandId to reconcile a recorded attempt without dispatching again. '
      + 'If reconciliation returns not_dispatched and start_new_command, use a new commandId after fixing the launch issue. '
      + 'Receipt observation and an optional status read do not prove launch success. '
    : '')
  + 'A native Codex or Claude conversation is a separate source, even when T3 uses that provider.'

/** Shared discovery for internal catalog groups and external MCP registration. */
export const boundCodingSessionTools = (gateway: CodingSessionToolGateway | undefined) =>
  gateway ? executorT3ToolOperations().filter(operation =>
    operation.kind === 'finite' && gateway.boundTools.has(operation.name)).map(operation => ({
    operation,
    scope: codingSessionToolScope(operation),
    scopes: codingSessionToolScopes(operation),
    description: codingSessionToolDescription(operation),
    inputSchema: executorT3ToolInputSchema(operation),
  })) : []

/**
 * Both tool surfaces call this adapter after their own credential/tool grant.
 * No retries, receipt synthesis, authority reconstruction or error-body logging.
 * A gateway rejection must already be a bounded, privacy-projected result.
 */
export const callCodingSessionTool = async (
  gateway: CodingSessionToolGateway | undefined,
  actor: AuthorizedActionContext,
  name: string,
  args: unknown,
  options: { grantedScopes: ReadonlySet<string>; signal?: AbortSignal },
): Promise<CodingSessionToolResult> => {
  if (!gateway || !gateway.boundTools.has(name)) return result('CODING_SESSION_OPERATION_UNBOUND')
  const operation = executorT3ToolOperations().find(entry => entry.name === name)
  if (!operation || operation.kind !== 'finite') return result('CODING_SESSION_OPERATION_UNBOUND')
  if (!actor.tenant.teamId) return result('CODING_SESSION_SELECTED_TEAM_REQUIRED')
  if (options.signal?.aborted) return result('CODING_SESSION_CALL_CANCELLED')
  let request: ExecutorT3ToolRequest
  try { request = decodeExecutorT3ToolInput(operation, args) } catch {
    return result('CODING_SESSION_INPUT_REJECTED')
  }
  const scope = codingSessionToolScope(operation, request)
  if (!options.grantedScopes.has(scope)) return result(`CODING_SESSION_SCOPE_REQUIRED:${scope}`)
  // Recheck availability immediately before the owner performs fresh admission.
  if (!gateway.boundTools.has(name)) return result('CODING_SESSION_OPERATION_UNBOUND')
  try {
    return boundedCodingSessionToolResult(await gateway.execute(actor, operation, request, options), request.commandId)
  } catch {
    // The adapter cannot distinguish rejection from a lost post-commit reply.
    // Do not echo provider/SDK errors or claim that a mutation was not applied.
    return { content: [{ type: 'text', text: JSON.stringify({
      error: 'CODING_SESSION_OUTCOME_UNKNOWN', commandId: request.commandId ?? null,
      retry: executorT3RpcInputPolicy(request).receipt === 'none' ? 'read_again' : 'reconcile_same_command',
    }) }], isError: true }
  }
}
