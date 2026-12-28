import { randomUUID } from 'node:crypto'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { executorT3ToolOperations, executorT3RpcInputPolicy, requestTargets, isExecutorT3Stream,
  type ExecutorT3ToolOperation, type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CodingSessionToolGateway, CodingSessionToolResult } from '../../coding-session-tool-adapter.js'
import { admitT3ActorOperationTarget, admitT3UiOperationTarget, supportsT3ActorFiniteOperation }
  from '../authorization/operation-admission.js'
import { admitT3ActorInspectionTarget } from '../authorization/actor-operation-authority.js'
import { createT3BrokerAuthorization, type T3BrokerAuthorityServices } from './authority.js'
import { createT3RuntimeLease, createT3InspectionRuntimeLease } from './runtime-lease.js'
import { executeT3Operation, type T3BrokerContext, type T3FiniteRequest } from './operations.js'
import { cancelT3Reader } from './reader.js'
import { snapshotT3ToolInput, snapshotT3ToolRequest, t3CodingSessionToolResult,
  t3LaunchReconciliationToolResult } from './tool-codec.js'
import { requireT3, T3BrokerError } from './validation.js'
import { T3EnvironmentError } from '../authorization/errors.js'
import { t3ToolLaunchIdentity } from './tool-launch-identity.js'
import { reconcileT3LaunchToolOperation } from './launch-tool-reconciliation.js'
import { consumeT3ActorToolGrant } from '../authorization/actor-tool-grant.js'
import { readT3PairedLaunchGrant } from '../authorization/paired-launch-origin.js'

export type T3CodingSessionToolGatewayServices = T3BrokerAuthorityServices & {
  encryptionKeyRing: EncryptionKeyRingInput;
}

const refused = (error: string): CodingSessionToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ error, retry: 'read_again' }) }], isError: true,
})

/** Production actor ingress to the same broker used by the original browser.
 * The registry names implemented finite policies, not actor entitlement or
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
    && (operation.receipt === 'none' && supportsT3ActorFiniteOperation(operation.method)
      || entrypoint === 'mcp' && operation.method === 'orchestration.launchThread'
        && operation.receipt === 'durable-command-or-delivery'))
    .map(operation => [operation.name, operation]))
  const broker = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    authorization: createT3BrokerAuthorization(deps) }

  const dispatch = async (actor: AuthorizedActionContext, operation: ExecutorT3ToolOperation,
    raw: ExecutorT3ToolRequest, caller?: AbortSignal): Promise<CodingSessionToolResult> => {
    let decoded: ExecutorT3ToolRequest | undefined
    let transport: ReturnType<typeof t3ToolLaunchIdentity> | undefined
    let dispatched = false
    const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(caller ? [caller] : [])])
    try {
      signal.throwIfAborted()
      requireT3(actor.tenant.teamId, 'T3_TOOL_SELECTED_TEAM_REQUIRED')
      const canonical = implemented.get(operation.name)
      requireT3(canonical && operation.method === canonical.method && operation.command === canonical.command,
        'T3_TOOL_OPERATION_UNBOUND')
      const input = snapshotT3ToolInput(canonical, raw)
      decoded = input
      const policy = executorT3RpcInputPolicy(input)
      const launch = input.method === 'orchestration.launchThread'
      requireT3(launch ? entrypoint === 'mcp' && policy.receipt === 'durable-command-or-delivery'
        : policy.receipt === 'none', 'T3_TOOL_OPERATION_UNBOUND')
      if (launch) {
        transport = t3ToolLaunchIdentity(input)
        const attempt = await reconcileT3LaunchToolOperation(deps, { actor, ...transport, request: input }, signal)
        signal.throwIfAborted()
        // Historical routing is private to reconciliation. Even erased or
        // pending attempts return here, without a current runtime or enqueue.
        if (attempt.disposition === 'recorded') return t3LaunchReconciliationToolResult(attempt.reconciliation)
        requireT3(attempt.disposition === 'unrecorded', 'T3_LAUNCH_RECONCILIATION_REQUIRED')
        if (actor.actionContext.agentCredentialId) {
          await deps.prisma.$transaction(async tx => {
            await consumeT3ActorToolGrant(tx, actor, 'command', { method: input.method })
            await readT3PairedLaunchGrant(tx, actor, {
              executorId: input.executorId, environmentId: input.environmentId,
            })
          })
        }
      }
      const targetInput = { executorId: input.executorId,
        environmentId: input.environmentId, targets: requestTargets(input), purpose: launch ? 'command' : 'read',
        operation: { method: input.method, ...(canonical.command ? { command: canonical.command } : {}) } } as const
      const target = launch ? await admitT3ActorInspectionTarget(deps, actor, targetInput, signal)
        : entrypoint === 'gateway'
        ? await admitT3UiOperationTarget(deps, actor, targetInput, signal)
        : await admitT3ActorOperationTarget(deps, actor, targetInput, signal)
      signal.throwIfAborted()
      const runtime = await (launch ? createT3InspectionRuntimeLease(deps.prisma, target, signal)
        : createT3RuntimeLease(deps.prisma, target, signal))
      const readerId = transport?.readerId ?? randomUUID()
      try {
        const routing = await runtime.current(signal)
        const request = snapshotT3ToolRequest(canonical, input,
          { ...routing, correlationId: transport?.correlationId ?? randomUUID(), relayOrdinal: 0 })
        requireT3(!isExecutorT3Stream(request), 'T3_TOOL_OPERATION_UNBOUND')
        const context: T3BrokerContext = { credential: { kind: entrypoint === 'gateway' ? 'ui' : 'actor', actor }, readerId,
          invalidated: runtime.invalidated, current: currentSignal => runtime.current(currentSignal) }
        // Unrecorded is a snapshot only. The broker atomically fences existing
        // attempts before inspection -> graph -> normal command admission.
        dispatched = true
        const reply = await executeT3Operation(broker, context, request as T3FiniteRequest, signal)
        signal.throwIfAborted()
        return t3CodingSessionToolResult(reply, request.commandId)
      } finally {
        runtime.close()
        // The exchange closes only a relay it actually acquired. A denied launch
        // with a deterministic reader must not cancel an earlier admitted attempt.
        if (!launch) await cancelT3Reader(broker, readerId)
      }
    } catch (error) {
      if (implemented.get(operation.name)?.method !== 'orchestration.launchThread') {
        return refused(caller?.aborted ? 'CODING_SESSION_CALL_CANCELLED' : 'CODING_SESSION_READ_UNAVAILABLE')
      }
      // A rejection of this invocation proves nothing about an earlier attempt
      // with the same command ID. Never manufacture a failed-effect receipt.
      const code = error instanceof T3BrokerError || error instanceof T3EnvironmentError ? error.code : undefined
      const remediation = code === 'T3_EXECUTION_ISSUER_UNAVAILABLE' ? 'renew_execution_key_approval'
        : code === 'T3_ENVIRONMENT_OFFLINE' || code === 'T3_LANE_OFFLINE' ? 'check_nessie_computer_connection'
        : !dispatched && code === 'T3_INSPECTION_RUNTIME_UNAVAILABLE' ? 'check_t3_on_selected_computer'
        : undefined
      return { content: [{ type: 'text', text: JSON.stringify({
        error: dispatched ? 'CODING_SESSION_OUTCOME_UNKNOWN' : 'CODING_SESSION_EXECUTION_UNAVAILABLE',
        outcome: 'unknown', commandId: decoded?.commandId ?? null,
        correlationId: transport?.correlationId ?? null, retry: 'reconcile_same_command',
        ...(remediation ? { remediation } : {}),
      }) }], isError: true }
    }
  }

  return {
    // A copied Set prevents callers from registering a ledger row by mutating discovery.
    get boundTools() { return new Set(implemented.keys()) },
    async execute(actor, operation, request, options) {
      if (!implemented.has(operation.name)) return refused('CODING_SESSION_OPERATION_UNBOUND')
      return dispatch(actor, operation, request, options.signal)
    },
  }
}
