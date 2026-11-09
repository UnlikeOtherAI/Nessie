import type { Prisma } from '@prisma/client'
import { decodeExecutorT3Routing, T3_LANE_LIMITS, T3_SOURCE_COMMIT,
  isT3NativeLaunchOperation, type ExecutorT3LaneOperation,
  type T3RuntimeAnnouncement } from '@nessie/schemas/t3-session'
import { lockT3Source, inspectT3SourceCurrentness } from '../source-index/currentness.js'
import { requireT3 } from './validation.js'
import { resolveT3InspectionRouting } from './inspection-routing.js'

/** The decoded original method selects availability, never a caller role flag.
 * Actual command admission and native phases remain independent prerequisites.
 */
export const resolveT3OperationRouting = (tx: Prisma.TransactionClient, request: ExecutorT3LaneOperation) =>
  isT3NativeLaunchOperation(request) ? resolveT3InspectionRouting(tx, request) : resolveT3BrokerRouting(tx, request)

/** Called only inside the existing signed daemon connection transaction. It
 * records a live graph descriptor, never native custody or human permission.
 */
export async function recordT3RuntimeAnnouncements(tx: Prisma.TransactionClient,
  executorId: string, connectionEpoch: string, runtimes: readonly T3RuntimeAnnouncement[], now: Date) {
  await tx.executorT3Runtime.updateMany({ where: { executorId }, data: { state: 'unavailable' } })
  for (const runtime of runtimes) {
    const root = await lockT3Source(tx, { executorId, ...runtime })
    requireT3(root.captureGeneration === runtime.captureGeneration, 'T3_CAPTURE_GENERATION_CONFLICT')
    const data = { ...runtime, connectionEpoch: BigInt(connectionEpoch),
      state: root.availability === 'available' ? runtime.state : 'unavailable',
      expiresAt: new Date(now.getTime() + T3_LANE_LIMITS.leaseMs) }
    await tx.executorT3Runtime.upsert({ where: { executorId_environmentId: {
      executorId, environmentId: runtime.environmentId,
    } }, create: { executorId, ...data }, update: data })
  }
}

export async function resolveT3BrokerRouting(tx: Prisma.TransactionClient,
  admission: { executorId: string; environmentId: string; connectionEpoch: string }) {
  const runtime = await tx.executorT3Runtime.findUnique({ where: { executorId_environmentId: {
    executorId: admission.executorId, environmentId: admission.environmentId,
  } } })
  requireT3(runtime && runtime.expiresAt > new Date() && runtime.state === 'ready'
    && runtime.connectionEpoch.toString() === admission.connectionEpoch
    && runtime.sourceRevision === T3_SOURCE_COMMIT, 'T3_RUNTIME_UNAVAILABLE')
  const source = await inspectT3SourceCurrentness(tx, runtime)
  requireT3(source.available && source.metadataComplete && source.catalogOrder === 'retained'
    && source.generation === runtime.captureGeneration, 'T3_CAPTURE_INCOMPLETE')
  const decoded = decodeExecutorT3Routing({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: runtime.sourceRevision, executorId: runtime.executorId, environmentId: runtime.environmentId,
    connectionEpoch: runtime.connectionEpoch.toString(), runtimeGeneration: runtime.runtimeGeneration,
    correlationId: 'routing-validation', relayOrdinal: 0 })
  const { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration } = decoded
  return { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration }
}
