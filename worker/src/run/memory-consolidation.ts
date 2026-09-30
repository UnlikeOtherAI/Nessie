import type { PrismaClient } from '@prisma/client'
import {
  consolidateRunMemories,
  gateCandidateExtraction,
  parseAndVerifyMemoryConsolidationJobPayload,
  mayWriteLegacyLearning, guardLegacyLearningWrite, LegacyLearningWriteBlocked,
  type CaptureConfig,
  type ConsolidationCandidateExtractor,
} from '@nessie/memory'
import type { LedgerIdentityService } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import { createMemoryCandidateExtractor } from './memory-candidate-extraction.js'
import { restoreMemoryAdmissionIdentity } from './memory-admission-origin.js'
import { recordMemoryReviewOutcome } from './memory-review-outcome.js'

import { buildRunMemoryConsolidationJobPayload } from './memory-consolidation-payload.js'
export { buildRunMemoryConsolidationJobPayload } from './memory-consolidation-payload.js'

const TOPIC = 'memory.run.consolidate'

export const MEMORY_CONSOLIDATION_TOPIC = TOPIC

export const enqueueRunMemoryConsolidation = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
  source: RunExecuteJobPayload,
): Promise<boolean> => {
  const payload = buildRunMemoryConsolidationJobPayload(source)

  return enqueueQueueJob(prisma, {
    idempotencyKey: `memory-run-consolidate:${payload.runId}`,
    payload,
    topic: TOPIC,
  })
}

export const executeRunMemoryConsolidationJob = async (
  deps: {
    candidateExtractor?: ConsolidationCandidateExtractor
    captureConfig: CaptureConfig
    ledgerIdentity?: LedgerIdentityService | null
    prisma: PrismaClient
    requireCapturedIdentity?: boolean
    attempt?: number
  },
  payload: unknown,
): Promise<void> => {
  let parsed = parseAndVerifyMemoryConsolidationJobPayload(payload)
  const attempt = deps.attempt ?? 1
  if (deps.requireCapturedIdentity && !parsed.source.uoaIdentity) {
    try {
      parsed = await restoreMemoryAdmissionIdentity(deps.prisma, parsed)
    } catch (error) {
      await recordMemoryReviewOutcome(deps.prisma, parsed, {
        attempt, outcome: 'blocked_identity', failureCode: 'original_admission_unavailable',
      })
      throw error
    }
  }
  const legacyScope = { organizationId: parsed.source.organizationId, userId: parsed.source.userId,
    threadId: parsed.source.threadId, agentIds: [parsed.source.agentId] }
  if (!(await mayWriteLegacyLearning(deps.captureConfig.pool, legacyScope))) {
    await recordMemoryReviewOutcome(deps.prisma, parsed, {
      attempt, outcome: 'no_change', failureCode: 'legacy_writer_disabled_by_cohort',
    })
    return
  }
  // Jev first: a run whose conversation holds nothing durable skips the call.
  const extractCandidates = gateCandidateExtraction(
    deps.captureConfig.decisionClient,
    parsed.origin,
    deps.candidateExtractor ?? createMemoryCandidateExtractor(
      { ledgerIdentity: deps.ledgerIdentity, prisma: deps.prisma },
      { origin: parsed.origin },
    ),
  )
  try {
    const result = await consolidateRunMemories(parsed, {
      ...deps.captureConfig,
      extractCandidates,
      beforePersist: async (client) => {
        await guardLegacyLearningWrite(client, legacyScope)
        await deps.captureConfig.beforePersist?.(client)
      },
    })
    const mismatched = (result.skippedReason?.startsWith('source_') ?? false)
      || result.skippedReason === 'missing_run'
      || result.skippedReason === 'missing_memory_scope'
    const committedCount = result.captured.filter((item) => !item.thought.isDuplicate).length
    await recordMemoryReviewOutcome(deps.prisma, parsed, {
      attempt,
      candidateCount: result.candidateCount,
      committedCount,
      ...(result.skippedReason ? { failureCode: result.skippedReason } : {}),
      outcome: mismatched ? 'blocked_authority' : committedCount ? 'committed' : 'no_change',
    })
  } catch (error) {
    if (error instanceof LegacyLearningWriteBlocked) {
      await recordMemoryReviewOutcome(deps.prisma, parsed, {
        attempt, outcome: 'no_change', failureCode: 'legacy_writer_disabled_by_cohort',
      })
      return
    }
    await recordMemoryReviewOutcome(deps.prisma, parsed, {
      attempt, outcome: 'retryable_failure', failureCode: 'consolidation_failed',
    })
    throw error
  }
}
