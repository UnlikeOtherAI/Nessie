import { Prisma } from '@prisma/client'
import { decodeExecutorT3Routing, T3_LANE_LIMITS, T3_SOURCE_COMMIT,
  type T3InspectionRuntimeAnnouncement } from '@nessie/schemas/t3-session'
import { lockT3Source } from '../source-index/currentness.js'
import { requireT3 } from './validation.js'

type StoredInspectionRuntime = {
  connectionEpoch: string
  runtimeGeneration: string
  sourceRevision: string
  physicalRootKey: string
  captureGeneration: string
}

const parseInspectionRuntime = (value: unknown): StoredInspectionRuntime | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (typeof r.connectionEpoch !== 'string' || typeof r.runtimeGeneration !== 'string'
    || typeof r.sourceRevision !== 'string' || typeof r.physicalRootKey !== 'string'
    || typeof r.captureGeneration !== 'string') return null
  return {
    connectionEpoch: r.connectionEpoch,
    runtimeGeneration: r.runtimeGeneration,
    sourceRevision: r.sourceRevision,
    physicalRootKey: r.physicalRootKey,
    captureGeneration: r.captureGeneration,
  }
}

/** Separate signed registry. A cold source graph never populates read readiness. */
export async function recordT3InspectionRuntimeAnnouncements(tx: Prisma.TransactionClient,
  executorId: string, connectionEpoch: string, runtimes: readonly T3InspectionRuntimeAnnouncement[], now: Date) {
  await tx.executorT3Environment.updateMany({
    where: { executorId, inspectionRuntimeExpiresAt: { not: null } },
    data: { inspectionRuntimeExpiresAt: now },
  })
  for (const runtime of runtimes) {
    requireT3(runtime.role === 'source-inspection', 'T3_INVALID_RUNTIME')
    const root = await lockT3Source(tx, { executorId, ...runtime })
    requireT3(root.captureGeneration === runtime.captureGeneration, 'T3_CAPTURE_GENERATION_CONFLICT')
    if (root.availability !== 'available') continue
    const stored: StoredInspectionRuntime = {
      connectionEpoch,
      runtimeGeneration: runtime.runtimeGeneration,
      sourceRevision: runtime.sourceRevision,
      physicalRootKey: runtime.physicalRootKey,
      captureGeneration: runtime.captureGeneration,
    }
    await tx.executorT3Environment.update({
      where: { executorId_environmentId: { executorId, environmentId: runtime.environmentId } },
      data: {
        inspectionRuntime: stored as unknown as Prisma.InputJsonValue,
        inspectionRuntimeExpiresAt: new Date(now.getTime() + T3_LANE_LIMITS.leaseMs),
      },
    })
  }
}

/** Routing availability only. The caller must separately consume current
 * source/actor/command authority, and enrolled graph evidence before execution.
 */
export async function resolveT3InspectionRouting(tx: Prisma.TransactionClient,
  input: { executorId: string; environmentId: string; connectionEpoch: string }) {
  const env = await tx.executorT3Environment.findUnique({
    where: { executorId_environmentId: { executorId: input.executorId, environmentId: input.environmentId } },
    select: { executorId: true, environmentId: true, inspectionRuntime: true, inspectionRuntimeExpiresAt: true },
  })
  const runtime = env ? parseInspectionRuntime(env.inspectionRuntime) : null
  requireT3(env && runtime && env.inspectionRuntimeExpiresAt && env.inspectionRuntimeExpiresAt > new Date()
    && runtime.connectionEpoch === input.connectionEpoch && runtime.sourceRevision === T3_SOURCE_COMMIT,
  'T3_INSPECTION_RUNTIME_UNAVAILABLE')
  const source = await lockT3Source(tx, {
    executorId: env.executorId,
    environmentId: env.environmentId,
    physicalRootKey: runtime.physicalRootKey,
  })
  requireT3(source.availability === 'available' && source.captureGeneration === runtime.captureGeneration,
    'T3_SOURCE_NOT_ADMITTED')
  const decoded = decodeExecutorT3Routing({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: runtime.sourceRevision, executorId: env.executorId, environmentId: env.environmentId,
    connectionEpoch: runtime.connectionEpoch, runtimeGeneration: runtime.runtimeGeneration,
    correlationId: 'inspection-routing-validation', relayOrdinal: 0 })
  const { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration } = decoded
  return { transportVersion, protocolVersion, sourceRevision, executorId, environmentId,
    connectionEpoch, runtimeGeneration }
}
