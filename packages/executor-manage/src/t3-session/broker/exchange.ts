import type { ExecutorT3Relay, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decodeExecutorT3LaneOperation, decodeExecutorT3LaneReply, encodeExecutorT3LaneReply,
  T3_LANE_LIMITS, isRetainedT3LaneOperation, isT3NativeLaunchOperation,
  type T3LaneExchangeResult } from '@nessie/schemas/t3-session'
import { authorizeExecutorDaemonControlCall, authorizeExecutorDaemonControlCallInTransaction }
  from '../../executor-daemon.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from '../../executor-command-codec.js'
import { parseT3LaneExchange, requireT3LaneCorrelation } from './lane-codec.js'
import { t3RelayDigest } from './crypto.js'
import { requireT3, T3BrokerError } from './validation.js'
import { lockT3BrokerAuthorities, type T3BrokerAuthorization } from './authority.js'
import { recordT3RuntimeAnnouncements, resolveT3OperationRouting } from './routing.js'
import { recordT3InspectionRuntimeAnnouncements } from './inspection-routing.js'
import { T3EnvironmentError } from '../authorization/errors.js'
import { retireT3Relay } from './retire.js'
import { prepareT3CatalogOffer } from './catalog-offer.js'
import { ExecutorError } from '../../executor-errors.js'
import { prepareT3BrokerInspections, exchangeT3BrokerInspections } from './inspection-exchange.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { prepareT3ExecutionOffer } from './execution-offer.js'
import { storeT3FiniteFragment, readT3FiniteTransfer } from './fragment-store.js'

export type T3BrokerDeps = {
  prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput; authorization: T3BrokerAuthorization;
  executionSigner?: T3NativeExecutionSigner;
}
export const t3RelayKey = (row: Pick<ExecutorT3Relay, 'executorId' | 'environmentId' | 'correlationId'>) => ({
  executorId_environmentId_correlationId: { executorId: row.executorId,
    environmentId: row.environmentId, correlationId: row.correlationId },
})
export function relayOperation(deps: Pick<T3BrokerDeps, 'encryptionKeyRing'>, row: ExecutorT3Relay) {
  requireT3(row.requestCiphertext, 'T3_LANE_CLOSED')
  const encoded = decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext).request
  requireT3(t3RelayDigest(deps.encryptionKeyRing, encoded, row.fingerprintKeyVersion).digest === row.requestDigest,
    'T3_LANE_CORRELATION')
  const request = decodeExecutorT3LaneOperation(encoded)
  requireT3(request.executorId === row.executorId && request.environmentId === row.environmentId
    && request.correlationId === row.correlationId && request.connectionEpoch === row.connectionEpoch.toString()
    && request.runtimeGeneration === row.runtimeGeneration, 'T3_LANE_CORRELATION')
  return request
}

/** The sole signed daemon session lane; authentication precedes authority reads.
 * Live authority is consumed again inside the connection-fenced transaction.
 */
export async function exchangeExecutorT3Operations(deps: T3BrokerDeps, input: unknown, now = new Date()) {
  const parsed = parseT3LaneExchange(input)
  requireT3(Buffer.byteLength(JSON.stringify(parsed)) <= T3_LANE_LIMITS.frameBytes + T3_LANE_LIMITS.controlBytes,
    'T3_LANE_CAPACITY')
  const { signature, ...payload } = parsed
  const control = { ...payload, signature, payload, type: 't3_operations' as const }
  await authorizeExecutorDaemonControlCall(deps.prisma, control,
    async tx => {
      await recordT3RuntimeAnnouncements(tx, parsed.executorId, parsed.connectionEpoch, parsed.runtimes, now)
      await recordT3InspectionRuntimeAnnouncements(tx, parsed.executorId, parsed.connectionEpoch,
        parsed.inspectionRuntimes ?? [], now)
    }, now)
  const candidates = await deps.prisma.executorT3Relay.findMany({ where: { executorId: parsed.executorId,
    connectionEpoch: BigInt(parsed.connectionEpoch), expiresAt: { gt: now }, state: { in: ['queued', 'offered', 'responding'] },
  }, orderBy: { createdAt: 'asc' }, take: T3_LANE_LIMITS.active })
  const prepared = new Map<string, Awaited<ReturnType<T3BrokerAuthorization['prepare']>>>()
  const deadline = AbortSignal.timeout(5_000)
  await Promise.all(candidates.map(async row => {
    try {
      const authority = await deps.authorization.restore(relayOperation(deps, row), row.authorityReference, deadline)
      prepared.set(JSON.stringify([row.environmentId, row.correlationId]), authority)
    } catch (error) {
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
    }
  }))
  const inspections = await prepareT3BrokerInspections(deps, parsed, T3_LANE_LIMITS.active - prepared.size)
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [...prepared.values(), ...inspections.map(item => item.authority)])
    return authorizeExecutorDaemonControlCallInTransaction(tx, control,
      tx => exchangePrepared(tx), new Date())
  })

  async function exchangePrepared(tx: Prisma.TransactionClient) {
    const result: T3LaneExchangeResult = { acknowledged: [], offers: [], controls: [],
      ...await exchangeT3BrokerInspections(tx, parsed, inspections, deps.executionSigner) }
    const consume = async (tx: Prisma.TransactionClient, row: ExecutorT3Relay) => {
      const authority = prepared.get(JSON.stringify([row.environmentId, row.correlationId]))
      try {
        requireT3(authority, 'T3_LANE_AUTHORITY_EXPIRED')
        requireT3(isRetainedT3LaneOperation(authority.admission.request)
          || isT3NativeLaunchOperation(authority.admission.request), 'T3_OPERATION_UNBOUND')
        await authority.consume(tx)
        const routing = await resolveT3OperationRouting(tx, authority.admission.request)
        requireT3(routing.runtimeGeneration === row.runtimeGeneration, 'T3_DELIVERY_FENCED')
        return authority
      } catch (error) {
        if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
        await retireT3Relay(tx, row)
        return null
      }
    }
    let buffered = (await tx.executorT3Relay.aggregate({ where: { executorId: parsed.executorId },
      _sum: { responseBytes: true } }))._sum.responseBytes ?? 0
    for (const frame of parsed.frames) {
      const key = { executorId: parsed.executorId,
        environmentId: frame.environmentId, correlationId: frame.correlationId }
      const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(key) })
      if (!row || row.expiresAt <= new Date() || row.state === 'cancelled' || row.state === 'expired') {
        result.controls.push({ ...key, state: 'cancel', nextOrdinal: 0 })
        continue
      }
      requireT3(row.connectionEpoch === BigInt(parsed.connectionEpoch)
        && row.runtimeGeneration === frame.runtimeGeneration, 'T3_DELIVERY_FENCED')
      const authority = await consume(tx, row)
      if (!authority) {
        result.controls.push({ ...key, state: 'cancel', nextOrdinal: 0 })
        continue
      }
      const digest = t3RelayDigest(deps.encryptionKeyRing, frame, row.fingerprintKeyVersion).digest
      if (row.responseOrdinal === frame.ordinal) {
        requireT3(row.responseDigest === digest, 'T3_FRAME_REPLAY_CONFLICT')
        result.acknowledged.push({ ...key, ordinal: frame.ordinal })
        continue
      }
      requireT3(row.state === 'offered' || row.state === 'responding', 'T3_DELIVERY_NOT_OFFERED')
      requireT3(row.responseCiphertext === null && frame.ordinal === row.responseOrdinal + 1
        && row.acknowledgedOrdinal === row.responseOrdinal, 'T3_LANE_CREDIT_REQUIRED')
      const request = relayOperation(deps, row)
      let reply = frame.reply
      if (frame.fragment !== undefined) {
        requireT3(authority.purpose === 'read', 'T3_FRAGMENT_OPERATION_UNBOUND')
      } else {
        requireT3(row.requestCiphertext && !readT3FiniteTransfer(
          decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext)), 'T3_FRAGMENT_KIND_CHANGED')
      }
      if (frame.fragment === undefined && reply !== undefined) {
        const decoded = decodeExecutorT3LaneReply(reply)
        requireT3LaneCorrelation(request, decoded)
        requireT3(row.stream ? decoded.kind !== 'result' : decoded.kind !== 'stream', 'T3_REPLY_KIND_MISMATCH')
        requireT3(row.stream || frame.final, 'T3_FINITE_REPLY_NOT_FINAL')
        let projected
        try { projected = await authority.project(decoded, tx) } catch (error) {
          if (!(error instanceof T3EnvironmentError)) throw error
          await retireT3Relay(tx, row)
          result.controls.push({ ...key, state: 'cancel', nextOrdinal: 0 })
          continue
        }
        requireT3LaneCorrelation(request, projected)
        reply = projected === decoded ? reply : encodeExecutorT3LaneReply(projected)
      } else if (frame.fragment === undefined) requireT3(row.stream && frame.final, 'T3_EMPTY_FINITE_REPLY')
      const response = frame.fragment === undefined ? { reply: reply ?? null, final: frame.final }
        : await storeT3FiniteFragment(tx, deps, row, request, frame)
      const bytes = Buffer.byteLength(JSON.stringify(response))
      requireT3(bytes <= T3_LANE_LIMITS.frameBytes && buffered + bytes <= T3_LANE_LIMITS.bufferedBytes,
        'T3_LANE_CAPACITY')
      if (!await consume(tx, row)) {
        result.controls.push({ ...key, state: 'cancel', nextOrdinal: 0 })
        continue
      }
      await tx.executorT3Relay.update({ where: t3RelayKey(row), data: {
        responseCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, response), responseBytes: bytes,
        responseOrdinal: frame.ordinal, responseDigest: digest, final: frame.final, state: 'responding',
      } })
      buffered += bytes
      result.acknowledged.push({ ...key, ordinal: frame.ordinal })
    }
    const active = new Set(parsed.active.map(row => JSON.stringify([row.environmentId, row.correlationId])))
    for (const candidate of candidates) {
      const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(candidate) })
      if (!row || row.expiresAt <= new Date() || !['queued', 'offered', 'responding'].includes(row.state)) continue
      const authority = await consume(tx, row)
      if (!authority) continue
      if (row.state === 'responding' && !row.final && !active.has(JSON.stringify([row.environmentId, row.correlationId]))) {
        // A restarted daemon lost this subscription's original iterator. Retire
        // demand so the client reconnects with its original source cursor.
        await retireT3Relay(tx, row)
        continue
      }
      if (row.state === 'queued' || row.state === 'offered' && !active.has(JSON.stringify([row.environmentId, row.correlationId]))) {
        if (result.offers.length + (result.inspections?.length ?? 0) >= T3_LANE_LIMITS.exchangeFrames) continue
        // Reserve the maximum descriptor/request bytes before issuing a lease;
        // a full batch must not mint unsent descriptors or stall on its own size.
        if (Buffer.byteLength(JSON.stringify([result.offers, result.inspections])) + T3_LANE_LIMITS.requestBytes
          + T3_LANE_LIMITS.controlBytes > T3_LANE_LIMITS.frameBytes) continue
        try {
          result.offers.push(isT3NativeLaunchOperation(authority.admission.request)
            ? await prepareT3ExecutionOffer(tx, deps, row, authority.admission)
            : await prepareT3CatalogOffer(tx, deps, row, authority.admission, relayOperation(deps, row)))
        } catch (error) {
          if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)
            && !(error instanceof ExecutorError)) throw error
          await retireT3Relay(tx, row)
          result.controls.push({ environmentId: row.environmentId, correlationId: row.correlationId,
            state: 'cancel', nextOrdinal: 0 })
          continue
        }
        if (row.commandId) await tx.executorT3Delivery.updateMany({ where: {
          executorId: row.executorId, environmentId: row.environmentId, correlationId: row.correlationId,
          state: 'prepared',
        }, data: { state: 'offered' } })
      }
    }
    for (const target of parsed.active) {
      const row = await tx.executorT3Relay.findUnique({
        where: t3RelayKey({ ...target, executorId: parsed.executorId }),
      })
      const current = row && row.expiresAt > new Date() && row.connectionEpoch === BigInt(parsed.connectionEpoch)
        && row.runtimeGeneration === target.runtimeGeneration && ['offered', 'responding'].includes(row.state)
      if (!current) result.controls.push({ ...target, state: 'cancel', nextOrdinal: 0 })
      else {
        const authority = await consume(tx, row)
        if (!authority) { result.controls.push({ ...target, state: 'cancel', nextOrdinal: 0 }); continue }
        result.controls.push({ ...target, state: row.responseCiphertext === null && !row.final ? 'credit' : 'hold',
          nextOrdinal: row.responseOrdinal + 1, expiresAt: row.expiresAt.toISOString() })
      }
    }
    return result
  }
}
