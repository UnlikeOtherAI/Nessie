import type { PrismaClient } from '@prisma/client'
import { buildRunMemoryConsolidationJobPayload } from './memory-consolidation-payload.js'
import {
  RunExecuteJobPayloadSchema,
  type RunMemoryConsolidateJobPayload,
} from '@nessie/schemas'

export class MemoryAdmissionIdentityUnavailableError extends Error {
  readonly code = 'MEMORY_ADMISSION_IDENTITY_UNAVAILABLE'

  constructor() {
    super('Memory learning requires the original admitted UOA identity')
    this.name = 'MemoryAdmissionIdentityUnavailableError'
  }
}

/**
 * Repair only the field older consolidation producers omitted. The retained
 * run.execute admission is authoritative; current owners, links and channel
 * memberships are deliberately absent from this lookup. Without that original
 * record an external-identity job remains quarantined.
 */
export const restoreMemoryAdmissionIdentity = async (
  prisma: Pick<PrismaClient, 'queueJob'>,
  payload: RunMemoryConsolidateJobPayload,
): Promise<RunMemoryConsolidateJobPayload> => {
  if (payload.source.uoaIdentity) return payload
  const admissions = await prisma.queueJob.findMany({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: payload.runId } },
    select: { payload: true },
    take: 2,
  })
  // Multiple admissions need an explicit historical audit, not a best guess.
  if (admissions.length !== 1) throw new MemoryAdmissionIdentityUnavailableError()
  const admitted = RunExecuteJobPayloadSchema.safeParse(admissions[0]?.payload)
  if (!admitted.success || !admitted.data.actorContext.actionContext.uoaIdentity) {
    throw new MemoryAdmissionIdentityUnavailableError()
  }
  const original = buildRunMemoryConsolidationJobPayload(admitted.data)
  const fields = [
    'agentId', 'organizationId', 'userId', 'teamId', 'projectId',
    'channelId', 'threadId', 'taskId',
  ] as const
  if (original.runId !== payload.runId
    || original.taskId !== payload.taskId
    || fields.some((field) => original.source[field] !== payload.source[field])) {
    throw new MemoryAdmissionIdentityUnavailableError()
  }
  return original
}
