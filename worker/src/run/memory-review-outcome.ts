import type { PrismaClient } from '@prisma/client'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'

export type MemoryReviewOutcome = {
  attempt: number
  candidateCount?: number
  committedCount?: number
  failureCode?: string
  outcome: 'no_change' | 'blocked_identity' | 'blocked_authority' | 'retryable_failure' | 'committed'
}

/** Metadata only: retained task provenance, never copied evidence or errors. */
export const recordMemoryReviewOutcome = async (
  prisma: Pick<PrismaClient, 'taskEvent'>,
  source: RunMemoryConsolidateJobPayload,
  outcome: MemoryReviewOutcome,
): Promise<void> => {
  await prisma.taskEvent.create({ data: {
    eventType: 'memory.review.outcome',
    taskId: source.taskId,
    payload: {
      ...outcome,
      schemaVersion: 1,
      runId: source.runId,
      workerBuild: process.env['NESSIE_BUILD_SHA'] ?? process.env['GIT_SHA'] ?? 'unknown',
      sourceOrganizationId: source.source.organizationId,
      sourceUserId: source.source.userId,
      sourceTeamId: source.source.teamId,
      inferenceAgentId: source.origin.agentId,
      inferenceRunId: source.origin.runId,
      capturedIdentity: source.source.uoaIdentity ? 'uoa' : 'local',
    },
  } })
}
