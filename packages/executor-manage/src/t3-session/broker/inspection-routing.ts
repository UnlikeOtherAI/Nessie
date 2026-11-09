import type { Prisma } from '@prisma/client'
import { decodeExecutorT3Routing, T3_LANE_LIMITS, T3_SOURCE_COMMIT,
  type T3InspectionRuntimeAnnouncement } from '@nessie/schemas/t3-session'
import { lockT3Source } from '../source-index/currentness.js'
import { requireT3 } from './validation.js'

/** Separate signed registry. A cold source graph never populates read readiness. */
export async function recordT3InspectionRuntimeAnnouncements(tx: Prisma.TransactionClient,
  executorId: string, connectionEpoch: string, runtimes: readonly T3InspectionRuntimeAnnouncement[], now: Date) {
  await tx.executorT3InspectionRuntime.updateMany({ where: { executorId }, data: { expiresAt: now } })
  for (const runtime of runtimes) {
    requireT3(runtime.role === 'source-inspection', 'T3_INVALID_RUNTIME')
    const root = await lockT3Source(tx, { executorId, ...runtime })
    requireT3(root.captureGeneration === runtime.captureGeneration, 'T3_CAPTURE_GENERATION_CONFLICT')
    if (root.availability !== 'available') continue
    const data = { environmentId: runtime.environmentId, runtimeGeneration: runtime.runtimeGeneration,
      sourceRevision: runtime.sourceRevision, physicalRootKey: runtime.physicalRootKey,
      captureGeneration: runtime.captureGeneration, connectionEpoch: BigInt(connectionEpoch),
      expiresAt: new Date(now.getTime() + T3_LANE_LIMITS.leaseMs) }
    await tx.executorT3InspectionRuntime.upsert({ where: { executorId_environmentId: {
      executorId, environmentId: runtime.environmentId,
    } }, create: { executorId, ...data }, update: data })
  }
}

/** Routing availability only. The caller must separately consume current
 * source/actor/command authority, and enrolled graph evidence before execution.
 */
export async function resolveT3InspectionRouting(tx: Prisma.TransactionClient,
  input: { executorId: string; environmentId: string; connectionEpoch: string }) {
  const runtime = await tx.executorT3InspectionRuntime.findUnique({ where: { executorId_environmentId: {
    executorId: input.executorId, environmentId: input.environmentId,
  } } })
  requireT3(runtime && runtime.expiresAt > new Date()
    && runtime.connectionEpoch.toString() === input.connectionEpoch && runtime.sourceRevision === T3_SOURCE_COMMIT,
  'T3_INSPECTION_RUNTIME_UNAVAILABLE')
  const source = await lockT3Source(tx, runtime)
  requireT3(source.availability === 'available' && source.captureGeneration === runtime.captureGeneration,
    'T3_SOURCE_NOT_ADMITTED')
  const decoded = decodeExecutorT3Routing({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: runtime.sourceRevision, executorId: runtime.executorId, environmentId: runtime.environmentId,
    connectionEpoch: runtime.connectionEpoch.toString(), runtimeGeneration: runtime.runtimeGeneration,
    correlationId: 'inspection-routing-validation', relayOrdinal: 0 })
  const { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration } = decoded
  return { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration }
}
