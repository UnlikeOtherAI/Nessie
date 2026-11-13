import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { encodeExecutorT3LaneOperation, T3_LANE_LIMITS, type T3LaneExchange,
  T3LaneInspectionAcceptedSchema, type T3LaneExchangeResult } from '@nessie/schemas/t3-session'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { pendingT3NativeExecutionInspections, readT3NativeExecutionInspection, refreshT3NativeExecutionInspection }
  from '../authorization/native-execution-inspection.js'
import { consumeT3NativeExecutionGraph } from '../authorization/native-execution-graph.js'
import { T3EnvironmentError } from '../authorization/errors.js'
import { t3RelayDigest } from './crypto.js'
import type { T3BrokerDeps } from './exchange.js'
import { requireT3, T3BrokerError } from './validation.js'
import { signT3NativeExecutionInspection } from './inspection-signing.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { resolveT3InspectionRouting } from './inspection-routing.js'

type Candidate = Awaited<ReturnType<typeof readT3NativeExecutionInspection>>
type Prepared = { candidate: Candidate;
  authority: Awaited<ReturnType<T3BrokerDeps['authorization']['restoreInspection']>> }

/** Called only after the real signed daemon preflight. Network identity refresh
 * stays outside locks; candidates never become authority by deserialization.
 */
export async function prepareT3BrokerInspections(deps: T3BrokerDeps, input: T3LaneExchange,
  capacity: number): Promise<Prepared[]> {
  const candidates = new Map<string, Candidate>()
  for (const frame of input.inspectionReceipts ?? []) {
    if (candidates.size >= capacity) break
    try {
      const row = await readT3NativeExecutionInspection(deps.prisma, input.executorId,
        frame.inspectionId, deps.encryptionKeyRing)
      candidates.set(frame.inspectionId, row)
    } catch (error) {
      // Expired/withdrawn inspection demand cannot stall independent lane work.
      // It receives no accepted acknowledgement; the native fixed deadline drains it.
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
    }
  }
  if (input.inspectionRuntimes?.length) {
    const pending = await pendingT3NativeExecutionInspections(deps.prisma, input.executorId, deps.encryptionKeyRing)
    for (const row of pending) {
      if (candidates.size >= capacity) break
      if (input.inspectionRuntimes.some(runtime => runtime.environmentId === row.request.environmentId
        && runtime.runtimeGeneration === row.request.runtimeGeneration)) candidates.set(row.inspectionId, row)
    }
  }
  requireT3(candidates.size <= capacity, 'T3_LANE_CAPACITY')
  const prepared: Prepared[] = []
  const signal = AbortSignal.timeout(5_000)
  for (const candidate of candidates.values()) {
    try {
      requireT3(candidate.request.executorId === input.executorId
        && candidate.request.connectionEpoch === input.connectionEpoch
        && t3RelayDigest(deps.encryptionKeyRing, encodeExecutorT3LaneOperation(candidate.request),
          candidate.fingerprintKeyVersion).digest === candidate.relayHmac, 'T3_LANE_CORRELATION')
      const authority = await deps.authorization.restoreInspection(candidate, signal)
      prepared.push({ candidate, authority })
    } catch (error) {
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
    }
  }
  return prepared
}

/** Same transaction and complete opaque prelock batch as ordinary lane work. */
export async function exchangeT3BrokerInspections(tx: Prisma.TransactionClient, input: T3LaneExchange,
  prepared: readonly Prepared[], signer: T3NativeExecutionSigner | undefined) {
  const inspections: NonNullable<T3LaneExchangeResult['inspections']> = []
  const inspectionAcknowledged: NonNullable<T3LaneExchangeResult['inspectionAcknowledged']> = []
  for (const { candidate, authority } of prepared) {
    const frame = input.inspectionReceipts?.find(item => item.inspectionId === candidate.inspectionId)
    try {
      await authority.consumeInspection(tx)
      const routing = await resolveT3InspectionRouting(tx, candidate.request)
      requireT3(routing.runtimeGeneration === candidate.request.runtimeGeneration, 'T3_DELIVERY_FENCED')
      if (frame) {
        const accepted = await consumeT3NativeExecutionGraph(tx, authority.admission, frame.receipt)
        await authority.consumeInspection(tx)
        const challenge = candidate.challenge
        inspectionAcknowledged.push(T3LaneInspectionAcceptedSchema.parse({ ...accepted,
          inspectionId: candidate.inspectionId, executorId: challenge.executorId,
          environmentId: challenge.environmentId, connectionEpoch: challenge.connectionEpoch,
          runtimeGeneration: challenge.runtimeGeneration, sourceRevision: challenge.sourceRevision,
          physicalRootKey: challenge.sourceRootKey, captureGeneration: challenge.sourceGeneration,
          correlationId: challenge.correlationId, commandId: challenge.commandId,
          requestSha256: challenge.requestSha256, relayHmac: challenge.relayHmac,
          receiptDigest: 'sha256:' + createHash('sha256').update(canonicalExecutorJson(frame.receipt)).digest('hex'),
        }))
        continue
      }
      if (inspections.length >= T3_LANE_LIMITS.exchangeFrames) continue
      requireT3(signer, 'T3_EXECUTION_SIGNER_UNBOUND')
      const challenge = await refreshT3NativeExecutionInspection(tx, authority.admission, candidate.inspectionId)
      const offer = { inspectionId: candidate.inspectionId,
        request: encodeExecutorT3LaneOperation(candidate.request), relayHmac: candidate.relayHmac,
        retentionExpiresAt: authority.deadline,
        inspection: signT3NativeExecutionInspection(signer, challenge) }
      // The original request limit plus eight signatures fit the lane frame
      // ceiling. Never extend a challenge because this exchange ran late.
      if (Buffer.byteLength(JSON.stringify(inspections)) + Buffer.byteLength(JSON.stringify(offer))
        > T3_LANE_LIMITS.frameBytes) continue
      inspections.push(offer)
    } catch (error) {
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
    }
  }
  return { inspections, inspectionAcknowledged }
}
