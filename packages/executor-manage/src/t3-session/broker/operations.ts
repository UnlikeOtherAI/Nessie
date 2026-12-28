import { setTimeout as delay } from 'node:timers/promises'
import { T3_LANE_LIMITS, type ExecutorT3Request, type ExecutorT3Result, type ExecutorT3Error,
  type ExecutorT3HttpRequest, type ExecutorT3HttpReply, type ExecutorT3HttpFailure,
  type ExecutorT3Routing, type ExecutorT3LaneOperation } from '@nessie/schemas/t3-session'
import { enqueueT3Operation } from './enqueue.js'
import { acknowledgeT3RelayFrame, cancelT3Relay, readT3RelayFrame } from './reader.js'
import type { T3BrokerDeps } from './exchange.js'
import type { T3BrokerCredential } from './authority.js'
import type { T3OperationInitiation } from '../authorization/operation-initiation.js'
import { requireT3, T3BrokerError } from './validation.js'
import { createT3FiniteAssembly } from './finite-assembly.js'
import { projectT3ReassembledReply } from './reassembled-reply.js'

export type T3FiniteRequest = Extract<ExecutorT3Request, {
  method: Extract<ExecutorT3Result, { kind: 'result' }>['method'];
}>
export type T3StreamRequest = Extract<ExecutorT3Request, {
  method: Extract<ExecutorT3Result, { kind: 'stream' }>['method'];
}>
export interface T3BrokerContext {
  readonly credential: T3BrokerCredential;
  readonly initiation?: T3OperationInitiation;
  readonly readerId: string;
  readonly invalidated: AbortSignal;
  current(signal: AbortSignal): Promise<Omit<ExecutorT3Routing, 'correlationId' | 'relayOrdinal'>>;
}

async function current(context: T3BrokerContext, request: ExecutorT3LaneOperation, signal: AbortSignal) {
  signal.throwIfAborted()
  const routing = await context.current(signal)
  signal.throwIfAborted()
  requireT3(routing.executorId === request.executorId && routing.environmentId === request.environmentId
    && routing.connectionEpoch === request.connectionEpoch && routing.runtimeGeneration === request.runtimeGeneration
    && routing.sourceRevision === request.sourceRevision, 'T3_DELIVERY_FENCED')
}

async function* exchange(deps: T3BrokerDeps, context: T3BrokerContext,
  request: ExecutorT3LaneOperation, caller: AbortSignal) {
  const signal = AbortSignal.any([caller, context.invalidated])
  await current(context, request, signal)
  const row = await enqueueT3Operation(deps, context.credential, context.readerId, request,
    new Date(), context.initiation, signal)
  const assembly = createT3FiniteAssembly()
  const retainFinalLaunch = context.credential.kind === 'actor'
    && request.kind === 'request' && request.method === 'orchestration.launchThread'
  try {
    for (;;) {
      await current(context, request, signal)
      const frame = await readT3RelayFrame(deps, row)
      await current(context, request, signal)
      if (!frame) { await delay(T3_LANE_LIMITS.pollMs, undefined, { signal }); continue }
      if (frame.fragment) {
        const bytes = assembly.accept(frame.fragment, frame.ordinal, frame.final)
        if (bytes) {
          const reply = await projectT3ReassembledReply(deps, row, bytes)
          await current(context, request, signal)
          if (reply.kind === 'transport-error') throw new T3BrokerError(`T3_TRANSPORT_${reply.code.toUpperCase()}`)
          yield reply
        }
        await acknowledgeT3RelayFrame(deps, row, frame.ordinal)
        if (frame.final) return
        continue
      }
      requireT3(!assembly.active, 'T3_FRAGMENT_KIND_CHANGED')
      if (frame.reply?.kind === 'transport-error') throw new T3BrokerError(`T3_TRANSPORT_${frame.reply.code.toUpperCase()}`)
      if (frame.reply) yield frame.reply
      await acknowledgeT3RelayFrame(deps, row, frame.ordinal, retainFinalLaunch)
      if (frame.final) return
    }
  } finally { assembly.dispose(); await cancelT3Relay(deps, row, retainFinalLaunch) }
}

export async function executeT3Operation(deps: T3BrokerDeps, context: T3BrokerContext,
  request: T3FiniteRequest, signal: AbortSignal): Promise<Extract<ExecutorT3Result, { kind: 'result' }> | ExecutorT3Error> {
  const iterator = exchange(deps, context, request, signal)
  try {
    const frame = await iterator.next()
    requireT3(!frame.done && (frame.value.kind === 'result' || frame.value.kind === 'error'), 'T3_REPLY_KIND_MISMATCH')
    // Resume once to acknowledge the final frame before handing it to the gateway.
    requireT3((await iterator.next()).done, 'T3_FINITE_REPLY_NOT_FINAL')
    return frame.value
  } finally { await iterator.return() }
}

export async function* openT3Subscription(deps: T3BrokerDeps, context: T3BrokerContext,
  request: T3StreamRequest, signal: AbortSignal): AsyncGenerator<Extract<ExecutorT3Result, { kind: 'stream' }> | ExecutorT3Error> {
  for await (const reply of exchange(deps, context, request, signal)) {
    requireT3(reply.kind === 'stream' || reply.kind === 'error', 'T3_REPLY_KIND_MISMATCH')
    yield reply
  }
}

export async function exchangeT3Resource(deps: T3BrokerDeps, context: T3BrokerContext,
  request: ExecutorT3HttpRequest, signal: AbortSignal): Promise<ExecutorT3HttpReply | ExecutorT3HttpFailure> {
  const iterator = exchange(deps, context, request, signal)
  try {
    const frame = await iterator.next()
    requireT3(!frame.done && (frame.value.kind === 'http-result' || frame.value.kind === 'http-error'), 'T3_REPLY_KIND_MISMATCH')
    requireT3((await iterator.next()).done, 'T3_FINITE_REPLY_NOT_FINAL')
    return frame.value
  } finally { await iterator.return() }
}
