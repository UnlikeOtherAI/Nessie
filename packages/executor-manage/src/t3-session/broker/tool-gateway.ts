import { randomUUID } from 'node:crypto'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { executorT3ToolOperations, executorT3RpcInputPolicy, requestTargets, isExecutorT3Stream,
  type ExecutorT3ToolOperation, type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CodingSessionToolGateway, CodingSessionToolResult } from '../../coding-session-tool-adapter.js'
import { admitT3ActorOperationTarget, admitT3UiOperationTarget, supportsT3ActorFiniteOperation }
  from '../authorization/operation-admission.js'
import { createT3BrokerAuthorization, type T3BrokerAuthorityServices } from './authority.js'
import { createT3RuntimeLease } from './runtime-lease.js'
import { executeT3Operation, type T3BrokerContext, type T3FiniteRequest } from './operations.js'
import { cancelT3Reader } from './reader.js'
import { snapshotT3ToolInput, snapshotT3ToolRequest, t3CodingSessionToolResult } from './tool-codec.js'
import { requireT3 } from './validation.js'

export type T3CodingSessionToolGatewayServices = T3BrokerAuthorityServices & {
  encryptionKeyRing: EncryptionKeyRingInput;
}

const refused = (error: string): CodingSessionToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error, retry: 'read_again' }) }], isError: true,
})

/** Production actor ingress to the same broker used by the original browser.
 * The registry names implemented finite read policies, not actor entitlement or
 * live source availability. Every invocation admits the current actor and all
 * decoded targets, then resolves the actual signed runtime before enqueueing.
 * Tool-grant owners must additionally enforce their normal per-call boundary.
 */
export function createT3CodingSessionToolGateway(deps: T3CodingSessionToolGatewayServices): CodingSessionToolGateway {
  return createFiniteGateway(deps, 'mcp')
}

/** Trusted UI middleware supplies the actual undelegated human. This is a
 * distinct admission producer, not an optional origin flag in tool arguments.
 */
export function createT3FiniteReadGateway(deps: T3CodingSessionToolGatewayServices): CodingSessionToolGateway {
  return createFiniteGateway(deps, 'gateway')
}

function createFiniteGateway(deps: T3CodingSessionToolGatewayServices,
  entrypoint: 'mcp' | 'gateway'): CodingSessionToolGateway {
  const implemented = new Map(executorT3ToolOperations().filter(operation => operation.kind === 'finite'
    && operation.receipt === 'none' && supportsT3ActorFiniteOperation(operation.method))
    .map(operation => [operation.name, operation]))
  const broker = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    authorization: createT3BrokerAuthorization(deps) }

  const dispatch = async (actor: AuthorizedActionContext, operation: ExecutorT3ToolOperation,
    raw: ExecutorT3ToolRequest, caller?: AbortSignal) => {
    const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(caller ? [caller] : [])])
    signal.throwIfAborted()
    requireT3(actor.tenant.teamId, 'T3_TOOL_SELECTED_TEAM_REQUIRED')
    const canonical = implemented.get(operation.name)
    requireT3(canonical && operation.method === canonical.method && operation.command === canonical.command,
      'T3_TOOL_OPERATION_UNBOUND')
    const input = snapshotT3ToolInput(canonical, raw)
    requireT3(executorT3RpcInputPolicy(input).receipt === 'none', 'T3_TOOL_OPERATION_UNBOUND')
    const targetInput = { executorId: input.executorId,
      environmentId: input.environmentId, targets: requestTargets(input), purpose: 'read',
      operation: { method: input.method, ...(canonical.command ? { command: canonical.command } : {}) } } as const
    const target = entrypoint === 'gateway'
      ? await admitT3UiOperationTarget(deps, actor, targetInput, signal)
      : await admitT3ActorOperationTarget(deps, actor, targetInput, signal)
    signal.throwIfAborted()
    const runtime = await createT3RuntimeLease(deps.prisma, target, signal)
    const readerId = randomUUID()
    try {
      const routing = await runtime.current(signal)
      const request = snapshotT3ToolRequest(canonical, input, { ...routing, correlationId: randomUUID(), relayOrdinal: 0 })
      requireT3(!isExecutorT3Stream(request), 'T3_TOOL_OPERATION_UNBOUND')
      const context: T3BrokerContext = { credential: { kind: entrypoint === 'gateway' ? 'ui' : 'actor', actor }, readerId,
        invalidated: runtime.invalidated, current: currentSignal => runtime.current(currentSignal) }
      const reply = await executeT3Operation(broker, context, request as T3FiniteRequest, signal)
      signal.throwIfAborted()
      return t3CodingSessionToolResult(reply, request.commandId)
    } finally {
      runtime.close()
      await cancelT3Reader(broker, readerId)
    }
  }

  return {
    // A copied Set prevents callers from registering a ledger row by mutating discovery.
    get boundTools() { return new Set(implemented.keys()) },
    async execute(actor, operation, request, options) {
      if (!implemented.has(operation.name)) return refused('CODING_SESSION_OPERATION_UNBOUND')
      try { return await dispatch(actor, operation, request, options.signal) } catch {
        // Original errors, target IDs and provider bodies may contain private
        // material. Only the shared projection path can release their contents.
        return refused(options.signal?.aborted ? 'CODING_SESSION_CALL_CANCELLED' : 'CODING_SESSION_READ_UNAVAILABLE')
      }
    },
  }
}
