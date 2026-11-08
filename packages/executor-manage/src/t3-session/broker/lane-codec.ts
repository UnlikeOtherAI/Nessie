import {
  decodeExecutorT3LaneReply, requireExecutorT3Correlation, requireExecutorT3HttpCorrelation,
  T3_SOURCE_COMMIT, type ExecutorT3LaneOperation, type ExecutorT3LaneReply, type T3LaneExchange,
  T3ExecutionReceiptSchema, T3_EXECUTION_GRAPH_DOMAIN,
  T3FiniteFragmentSchema,
} from '@nessie/schemas/t3-session'
import { object, requireT3, signed, signedFields, text } from './validation.js'

export function requireT3LaneCorrelation(request: ExecutorT3LaneOperation, reply: ExecutorT3LaneReply) {
  if (request.kind === 'request') {
    requireT3(reply.kind === 'result' || reply.kind === 'stream' || reply.kind === 'error'
      || reply.kind === 'transport-error', 'T3_REPLY_KIND_MISMATCH')
    requireExecutorT3Correlation(request, reply)
  } else if (reply.kind === 'transport-error') {
    requireT3(request.executorId === reply.executorId && request.environmentId === reply.environmentId
      && request.connectionEpoch === reply.connectionEpoch && request.runtimeGeneration === reply.runtimeGeneration
      && request.correlationId === reply.correlationId && request.sourceRevision === reply.sourceRevision,
    'T3_HTTP_REPLY_CORRELATION_MISMATCH')
  } else {
    requireT3(reply.kind === 'http-result' || reply.kind === 'http-error', 'T3_REPLY_KIND_MISMATCH')
    requireExecutorT3HttpCorrelation(request, reply)
    requireT3(request.sourceRevision === reply.sourceRevision, 'T3_HTTP_REPLY_CORRELATION_MISMATCH')
  }
}

export function parseT3LaneExchange(value: unknown): T3LaneExchange {
  const row = object(value, [...signedFields, 'operation', 'frames', 'active', 'runtimes',
    'inspectionRuntimes', 'inspectionReceipts'])
  requireT3(row.operation === 't3.operations.exchange', 'T3_INVALID_OPERATION')
  requireT3(Array.isArray(row.frames) && row.frames.length <= 8 && Array.isArray(row.active)
    && row.active.length <= 64, 'T3_LANE_CAPACITY')
  const frames = row.frames.map(value => {
    const frame = object(value, ['environmentId', 'correlationId', 'runtimeGeneration',
      'ordinal', 'final', 'reply', 'fragment'])
    requireT3(typeof frame.ordinal === 'number' && Number.isSafeInteger(frame.ordinal)
      && frame.ordinal >= 0 && frame.ordinal <= 2147483646 && typeof frame.final === 'boolean', 'T3_INVALID_FRAME')
    requireT3(frame.reply !== undefined || frame.fragment !== undefined || frame.final, 'T3_INVALID_FRAME')
    requireT3(frame.reply === undefined || frame.fragment === undefined, 'T3_INVALID_FRAME')
    // Validate without replacing the signed wire representation.
    if (frame.reply !== undefined) decodeExecutorT3LaneReply(frame.reply)
    const fragment = frame.fragment === undefined ? undefined : T3FiniteFragmentSchema.parse(frame.fragment)
    return { environmentId: text(frame.environmentId), correlationId: text(frame.correlationId),
      runtimeGeneration: text(frame.runtimeGeneration), ordinal: frame.ordinal, final: frame.final,
      ...(frame.reply === undefined ? {} : { reply: frame.reply as T3LaneExchange['frames'][number]['reply'] }),
      ...(fragment === undefined ? {} : { fragment }) }
  })
  const active = row.active.map(value => {
    const target = object(value, ['environmentId', 'correlationId', 'runtimeGeneration'])
    return { environmentId: text(target.environmentId), correlationId: text(target.correlationId),
      runtimeGeneration: text(target.runtimeGeneration) }
  })
  requireT3(new Set(active.map(target => JSON.stringify([target.environmentId, target.correlationId]))).size === active.length,
    'T3_DUPLICATE_ACTIVE_ATTEMPT')
  requireT3(Array.isArray(row.runtimes) && row.runtimes.length <= 64, 'T3_LANE_CAPACITY')
  const runtimes: T3LaneExchange['runtimes'] = row.runtimes.map(value => {
    const runtime = object(value, ['environmentId', 'runtimeGeneration', 'sourceRevision',
      'physicalRootKey', 'captureGeneration', 'state'])
    requireT3(runtime.sourceRevision === T3_SOURCE_COMMIT
      && (runtime.state === 'ready' || runtime.state === 'unavailable'), 'T3_INVALID_RUNTIME')
    return { environmentId: text(runtime.environmentId), runtimeGeneration: text(runtime.runtimeGeneration),
      sourceRevision: T3_SOURCE_COMMIT, physicalRootKey: text(runtime.physicalRootKey),
      captureGeneration: text(runtime.captureGeneration), state: runtime.state }
  })
  requireT3(new Set(runtimes.map(runtime => runtime.environmentId)).size === runtimes.length, 'T3_DUPLICATE_RUNTIME')
  const inspectionRuntimes = row.inspectionRuntimes === undefined ? undefined : (() => {
    requireT3(Array.isArray(row.inspectionRuntimes) && row.inspectionRuntimes.length <= 64, 'T3_LANE_CAPACITY')
    return row.inspectionRuntimes.map(value => {
      const item = object(value, ['environmentId', 'runtimeGeneration'])
      requireT3(runtimes.some(runtime => runtime.state === 'ready' && runtime.environmentId === item.environmentId
        && runtime.runtimeGeneration === item.runtimeGeneration), 'T3_INVALID_RUNTIME')
      return { environmentId: text(item.environmentId), runtimeGeneration: text(item.runtimeGeneration) }
    })
  })()
  const inspectionReceipts = row.inspectionReceipts === undefined ? undefined : (() => {
    requireT3(Array.isArray(row.inspectionReceipts) && row.inspectionReceipts.length <= 8, 'T3_LANE_CAPACITY')
    const receipts = row.inspectionReceipts.map(value => {
      const item = object(value, ['inspectionId', 'receipt'])
      const inspectionId = text(item.inspectionId)
      requireT3(/^[a-f0-9]{64}$/u.test(inspectionId), 'T3_INVALID_INSPECTION')
      const receipt = T3ExecutionReceiptSchema.parse(item.receipt)
      requireT3(receipt.domain === T3_EXECUTION_GRAPH_DOMAIN, 'T3_EXECUTION_GRAPH_REQUIRED')
      return { inspectionId, receipt }
    })
    requireT3(new Set(receipts.map(item => item.inspectionId)).size === receipts.length, 'T3_DUPLICATE_INSPECTION')
    return receipts
  })()
  return { ...signed(row), operation: 't3.operations.exchange', frames, active, runtimes,
    ...(inspectionRuntimes === undefined ? {} : { inspectionRuntimes }),
    ...(inspectionReceipts === undefined ? {} : { inspectionReceipts }) }
}
