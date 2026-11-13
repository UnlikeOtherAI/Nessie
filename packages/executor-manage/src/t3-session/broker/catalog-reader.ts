import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { decodeExecutorT3LaneOperation, decodeExecutorT3ToolInput, executorT3ToolOperations,
  requestTargets, type ExecutorT3LaneReply } from '@nessie/schemas/t3-session'
import { admitT3UiOperationTarget, admitT3ActorOperationTarget, actorOperationSource }
  from '../authorization/actor-operation-authority.js'
import { createT3BrokerAuthorization } from './authority.js'
import { createT3RuntimeLease } from './runtime-lease.js'
import { executeT3Operation, exchangeT3Resource, type T3BrokerContext, type T3FiniteRequest } from './operations.js'
import { cancelT3Reader } from './reader.js'
import { snapshotT3ToolRequest } from './tool-codec.js'
import { requireT3 } from './validation.js'
import type { T3CodingSessionToolGatewayServices } from './tool-gateway.js'

export type T3CatalogRead = {
  executorId: string; environmentId: string;
  method: 'orchestration.shellSnapshot' | 'orchestration.getArchivedShellSnapshot'
    | 'orchestration.getThreadFamily' | 'orchestration.getOlderSettledThreads';
  input: unknown;
}

/** Typed finite broker composition. It shares the actual admission, signed lane,
 * projection and cancellation path; it never serializes through tool truncation.
 * The entrypoint is selected by server composition, never by a request body.
 */
export async function openT3CatalogReader(deps: T3CodingSessionToolGatewayServices,
  actor: AuthorizedActionContext, input: T3CatalogRead, signal: AbortSignal, entrypoint: 'gateway' | 'mcp') {
  const shell = input.method === 'orchestration.shellSnapshot'
  const operation = executorT3ToolOperations().find(row => row.method === input.method)
  requireT3(shell || operation?.kind === 'finite' && operation.receipt === 'none', 'T3_CATALOG_OPERATION_UNBOUND')
  const rpc = !shell && operation ? decodeExecutorT3ToolInput(operation, {
    executorId: input.executorId, environmentId: input.environmentId, input: input.input,
  }) : undefined
  const admit = entrypoint === 'gateway' ? admitT3UiOperationTarget : admitT3ActorOperationTarget
  const target = { executorId: input.executorId, environmentId: input.environmentId,
    targets: rpc ? requestTargets(rpc) : [], purpose: 'read' as const, operation: { method: input.method } }
  const admission = await admit(deps, actor, target, signal)
  const origin = actorOperationSource(admission)
  const runtime = await createT3RuntimeLease(deps.prisma, admission, signal)
  const broker = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    authorization: createT3BrokerAuthorization(deps) }
  const readerId = randomUUID()
  const current = async () => {
    const next = await admit(deps, actor, target, signal)
    const source = actorOperationSource(next)
    requireT3(JSON.stringify(source.reference.target) === JSON.stringify(origin.reference.target), 'T3_CATALOG_STALE')
    return source
  }
  return {
    origin,
    async read(): Promise<ExecutorT3LaneReply> {
      await current()
      const routing = await runtime.current(signal)
      const context: T3BrokerContext = { credential: { kind: entrypoint === 'gateway' ? 'ui' : 'actor', actor },
        readerId, invalidated: runtime.invalidated, current: check => runtime.current(check) }
      const envelope = { ...routing, correlationId: randomUUID(), relayOrdinal: 0 }
      let reply: ExecutorT3LaneReply
      if (shell) {
        const request = decodeExecutorT3LaneOperation({ ...envelope, kind: 'http-request',
          endpoint: 'shellSnapshot', query: { omitIdleSubagents: '1', omitOlderSettled: '1' }, headers: {} })
        requireT3(request.kind === 'http-request', 'T3_CATALOG_OPERATION_UNBOUND')
        reply = await exchangeT3Resource(broker, context, request, signal)
      } else {
        requireT3(operation && rpc, 'T3_CATALOG_OPERATION_UNBOUND')
        const request = snapshotT3ToolRequest(operation, rpc, envelope)
        reply = await executeT3Operation(broker, context, request as T3FiniteRequest, signal)
      }
      await current()
      signal.throwIfAborted()
      return reply
    },
    current,
    async close() { runtime.close(); await cancelT3Reader(broker, readerId) },
  }
}
