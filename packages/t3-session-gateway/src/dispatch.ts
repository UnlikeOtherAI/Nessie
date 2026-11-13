import { randomUUID } from 'node:crypto'
import * as Schema from 'effect/Schema'
import * as RpcSchema from 'effect/rpc/RpcSchema'
import {
  ExecutorT3Descriptors, ExecutorT3Error, ExecutorT3HttpFailure, ExecutorT3HttpReply,
  ExecutorT3HttpRequest, ExecutorT3HttpEndpoints, ExecutorT3Request, ExecutorT3Result,
  requireExecutorT3Correlation, requireExecutorT3HttpCorrelation,
  executorT3RpcOperationPolicy, executorT3RpcInputPolicy,
  type ExecutorT3Descriptor, type ExecutorT3HttpEndpoint, type ExecutorT3Method,
} from '@nessie/executor-protocol/t3-session'
import ledger from '@nessie/executor-protocol/t3-session/ledger' with { type: 'json' }
import { T3GatewayTransportError, type T3GatewayBinding, type T3FiniteRequest,
  type T3StreamRequest, type T3StreamReply, type T3FiniteReply } from './contracts.js'

const strict = { onExcessProperty: 'error' } as const
const requestType = Schema.decodeUnknownSync(Schema.toType(ExecutorT3Request), strict)
const resultType = Schema.decodeUnknownSync(Schema.toType(ExecutorT3Result), strict)
const errorType = Schema.decodeUnknownSync(Schema.toType(ExecutorT3Error), strict)

export const isT3Method = (method: string): method is ExecutorT3Method =>
  Object.hasOwn(ExecutorT3Descriptors, method)

export const isT3StreamRequest = (request: ExecutorT3Request): request is T3StreamRequest =>
  RpcSchema.isStreamSchema(ExecutorT3Descriptors[request.method].successSchema)

// Name the original contracts in declarations instead of serializing every schema.
export type T3GatewayOperation = (typeof ledger.rpc)[ExecutorT3Method] & {
  method: ExecutorT3Method
  contract: ExecutorT3Descriptor<ExecutorT3Method>
} & ReturnType<typeof executorT3RpcOperationPolicy>
export type T3GatewayRequestPolicy = T3GatewayOperation & ReturnType<typeof executorT3RpcInputPolicy>
export type T3GatewayHttpOperation = (typeof ledger.http)[`orchestration.${ExecutorT3HttpEndpoint}`] & {
  endpoint: ExecutorT3HttpEndpoint
  contract: (typeof ExecutorT3HttpEndpoints)[ExecutorT3HttpEndpoint]
}

/** Input-dependent requirements accompany the original tool descriptor. */
export const t3GatewayOperation = (method: ExecutorT3Method): T3GatewayOperation => ({
  ...ledger.rpc[method], method, contract: ExecutorT3Descriptors[method],
  ...executorT3RpcOperationPolicy(method),
})

/** Policy metadata, never proof of admission. The broker enforces it on the decoded input. */
export const t3GatewayRequestPolicy = (request: ExecutorT3Request): T3GatewayRequestPolicy => ({
  ...t3GatewayOperation(request.method), ...executorT3RpcInputPolicy(request),
})

const requireInputReceipt = (request: ExecutorT3Request): void => {
  if (t3GatewayRequestPolicy(request).receipt === 'durable-command-or-delivery' && !request.commandId) {
    throw new T3GatewayTransportError('invalid_request')
  }
}

export const t3GatewayHttpOperation = (endpoint: ExecutorT3HttpEndpoint): T3GatewayHttpOperation => ({
  ...ledger.http[`orchestration.${endpoint}`], endpoint, contract: ExecutorT3HttpEndpoints[endpoint],
})

export const prepareT3RpcRequest = async (
  binding: T3GatewayBinding, method: ExecutorT3Method, input: unknown,
  operationId: string | undefined, signal: AbortSignal,
): Promise<ExecutorT3Request> => {
  signal = AbortSignal.any([signal, binding.invalidated])
  signal.throwIfAborted()
  const routing = await binding.current(signal)
  signal.throwIfAborted()
  // Source commands keep their own identity. Non-command mutations require a
  // caller-retained operation ID; the socket request ID is never a receipt key.
  const commandId = input && typeof input === 'object' && 'commandId' in input ? input.commandId : operationId
  if (operationId !== undefined && commandId !== operationId) throw new T3GatewayTransportError('invalid_request')
  try {
    const request = requestType({ ...routing, correlationId: randomUUID(), relayOrdinal: 0,
      kind: 'request', method, input, ...(commandId === undefined ? {} : { commandId }) })
    requireInputReceipt(request)
    return request
  } catch { throw new T3GatewayTransportError('invalid_request') }
}

export const dispatchT3Http = async (
  binding: T3GatewayBinding, endpoint: ExecutorT3HttpEndpoint,
  input: { params?: unknown; query?: unknown; headers: unknown }, signal: AbortSignal,
) => {
  signal = AbortSignal.any([signal, binding.invalidated])
  signal.throwIfAborted()
  const routing = await binding.current(signal)
  signal.throwIfAborted()
  let request: ExecutorT3HttpRequest
  try {
    request = Schema.decodeUnknownSync(ExecutorT3HttpRequest, strict)({
      ...routing, correlationId: randomUUID(), relayOrdinal: 0, kind: 'http-request', endpoint, ...input,
    })
  } catch { throw new T3GatewayTransportError('invalid_request') }
  const reply = await binding.http(request, signal)
  signal.throwIfAborted()
  const checked = reply.kind === 'http-error'
    ? Schema.decodeUnknownSync(Schema.toType(ExecutorT3HttpFailure), strict)(reply)
    : Schema.decodeUnknownSync(Schema.toType(ExecutorT3HttpReply), strict)(reply)
  requireExecutorT3HttpCorrelation(request, checked)
  if (request.sourceRevision !== checked.sourceRevision || request.sourceThreadId !== checked.sourceThreadId) {
    throw new T3GatewayTransportError('correlation')
  }
  if (checked.kind === 'http-result' && ![...ExecutorT3HttpEndpoints[endpoint].success]
    .some(schema => (schema.ast.annotations?.httpApiStatus ?? 200) === checked.status)) {
    throw new T3GatewayTransportError('correlation')
  }
  await requireCurrentRouting(binding, request, signal)
  signal.throwIfAborted()
  // Encode the full original schema before selecting the raw body. Dates and
  // compact tables survive; no ordinary Nessie {data} envelope reaches the client.
  const encoded = checked.kind === 'http-error'
    ? Schema.encodeSync(Schema.toCodecJson(ExecutorT3HttpFailure))(checked)
    : Schema.encodeSync(Schema.toCodecJson(ExecutorT3HttpReply))(checked)
  if (!encoded || typeof encoded !== 'object' || Array.isArray(encoded) || !('body' in encoded)) {
    throw new T3GatewayTransportError('correlation')
  }
  return { status: checked.status, body: encoded.body }
}

export const dispatchT3Finite = async (
  binding: T3GatewayBinding, request: T3FiniteRequest, signal: AbortSignal,
): Promise<T3FiniteReply> => {
  signal = AbortSignal.any([signal, binding.invalidated])
  signal.throwIfAborted()
  // Tool adapters may already have a decoded request. Validate here too so they
  // cannot skip conditional receipt checks by bypassing the preparation helper.
  const checkedRequest = requestType(request)
  if (isT3StreamRequest(checkedRequest)) throw new T3GatewayTransportError('invalid_request')
  requireInputReceipt(checkedRequest)
  request = checkedRequest
  await requireCurrentRouting(binding, request, signal)
  signal.throwIfAborted()
  const reply = await binding.finite(request, signal)
  signal.throwIfAborted()
  const checked = reply.kind === 'error' ? errorType(reply) : resultType(reply)
  requireExecutorT3Correlation(request, checked)
  if (checked.kind === 'stream' || request.sourceThreadId !== checked.sourceThreadId) {
    throw new T3GatewayTransportError('correlation')
  }
  await requireCurrentRouting(binding, request, signal)
  signal.throwIfAborted()
  return checked
}

export async function* dispatchT3Stream(
  binding: T3GatewayBinding, request: T3StreamRequest, signal: AbortSignal,
): AsyncGenerator<T3StreamReply> {
  signal = AbortSignal.any([signal, binding.invalidated])
  signal.throwIfAborted()
  const checkedRequest = requestType(request)
  if (!isT3StreamRequest(checkedRequest)) throw new T3GatewayTransportError('invalid_request')
  requireInputReceipt(checkedRequest)
  request = checkedRequest
  await requireCurrentRouting(binding, request, signal)
  signal.throwIfAborted()
  let ordinal = -1
  for await (const reply of binding.stream(request, signal)) {
    signal.throwIfAborted()
    const checked = reply.kind === 'error' ? errorType(reply) : resultType(reply)
    requireExecutorT3Correlation(request, checked)
    if (checked.kind === 'result' || request.sourceThreadId !== checked.sourceThreadId) {
      throw new T3GatewayTransportError('correlation')
    }
    await requireCurrentRouting(binding, request, signal)
    signal.throwIfAborted()
    // The authenticated broker may replay a relay frame after reconnect. This
    // ordinal is not the source sequence used by the original client reducer.
    if (checked.relayOrdinal <= ordinal) continue
    ordinal = checked.relayOrdinal
    yield checked
    if (checked.kind === 'error') return
  }
}

const requireCurrentRouting = async (
  binding: T3GatewayBinding, previous: ExecutorT3Request | ExecutorT3HttpRequest, signal: AbortSignal,
) => {
  const current = await binding.current(signal)
  if (current.executorId !== previous.executorId || current.environmentId !== previous.environmentId
    || current.connectionEpoch !== previous.connectionEpoch || current.runtimeGeneration !== previous.runtimeGeneration
    || current.sourceRevision !== previous.sourceRevision || current.sourceThreadId !== previous.sourceThreadId) {
    throw new T3GatewayTransportError('correlation')
  }
}
