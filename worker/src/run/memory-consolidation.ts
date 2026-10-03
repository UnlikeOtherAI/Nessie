import type { PrismaClient } from '@prisma/client'
import {
  type AgentPreferenceWrite,
  consolidateRunMemories,
  deriveMemoryConsolidationInferenceOrigin,
  gateCandidateExtraction,
  parseAndVerifyMemoryConsolidationJobPayload,
  type CaptureConfig,
  type ConsolidationCandidateExtractor,
} from '@nessie/memory'
import {
  attributionFromActorContext,
  LedgerAttributionError,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  MemoryConsolidationSourceSchema,
  type RunExecuteJobPayload,
  type RunMemoryConsolidateJobPayload,
} from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import { createAgentPreferenceWriter } from './agent-preference-document.js'
import { createMemoryCandidateExtractor } from './memory-candidate-extraction.js'

const TOPIC = 'memory.run.consolidate'

export const MEMORY_CONSOLIDATION_TOPIC = TOPIC

export const buildRunMemoryConsolidationJobPayload = (
  source: RunExecuteJobPayload,
): RunMemoryConsolidateJobPayload => {
  const launch = attributionFromActorContext(source.actorContext)
  const missing = [
    !launch.userId ? 'user_id' : null,
    !launch.teamId ? 'team_id' : null,
  ].filter((field): field is string => field !== null)
  if (missing.length > 0) {
    throw new LedgerAttributionError(missing)
  }
  const immutableSource = MemoryConsolidationSourceSchema.parse({
    agentId: source.agentId,
    channelId: launch.channelId,
    organizationId: launch.organizationId,
    ...(launch.projectId ? { projectId: launch.projectId } : {}),
    taskId: source.taskId,
    teamId: launch.teamId,
    threadId: source.threadId,
    userId: launch.userId,
  })
  const origin = deriveMemoryConsolidationInferenceOrigin({
    runId: source.runId,
    source: immutableSource,
  })

  return parseAndVerifyMemoryConsolidationJobPayload({
    origin,
    runId: source.runId,
    source: immutableSource,
    taskId: source.taskId,
  })
}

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
    /** The agent-document writer; the real one by default. */
    applyAgentPreference?: AgentPreferenceWrite
    candidateExtractor?: ConsolidationCandidateExtractor
    captureConfig: CaptureConfig
    ledgerIdentity?: LedgerIdentityService | null
    prisma: PrismaClient
  },
  payload: unknown,
): Promise<void> => {
  const parsed = parseAndVerifyMemoryConsolidationJobPayload(payload)
  // Jev first: a run whose conversation holds nothing durable skips the call.
  const extractCandidates = gateCandidateExtraction(
    deps.captureConfig.decisionClient,
    parsed.origin,
    deps.candidateExtractor ?? createMemoryCandidateExtractor(
      { ledgerIdentity: deps.ledgerIdentity, prisma: deps.prisma },
      { origin: parsed.origin },
    ),
  )
  const result = await consolidateRunMemories(parsed, {
    ...deps.captureConfig,
    applyAgentPreference: deps.applyAgentPreference
      ?? createAgentPreferenceWriter({ origin: parsed.origin, prisma: deps.prisma }),
    extractCandidates,
  })
  if (result.skippedReason) {
    console.warn(
      `[worker.memory] skipped run memory consolidation for ${parsed.runId}: ${result.skippedReason}`,
    )
  }
}
