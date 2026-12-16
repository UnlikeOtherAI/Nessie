import { Prisma, type PrismaClient } from '@prisma/client'
import {
  consolidateRunMemories,
  deriveMemoryConsolidationInferenceOrigin,
  gateCandidateExtraction,
  parseAndVerifyMemoryConsolidationJobPayload,
  type CaptureConfig,
  type ConsolidationCandidateExtractor,
  type ObserveConsolidation,
} from '@nessie/memory'
import {
  attributionFromActorContext,
  LedgerAttributionError,
  QueueRetryAfterError,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  MemoryConsolidationSourceSchema,
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type RunExecuteJobPayload,
  type RunMemoryConsolidateJobPayload,
} from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import {
  agentMemoryEnabled,
  runMemoryPerson,
  type LearnedMemoryService,
} from './learned-memory.js'
import { admitWaitingMemories } from './memory-admission.js'
import type { WorkerCoreSubscriptionDeps } from '../worker-runtime-types.js'
import type { WorkerHumanAuthorityDeps } from './human-authority.js'
import { consolidationCheckpoint } from './memory-consolidation-progress.js'
import { discardUnsealed, PRACTICE_REVIEW_TOPIC, savePracticeBatch } from './team-practice-batch.js'
import { drainPracticeBatch, type PracticeInference } from './team-practice.js'
import { createMemoryCandidateExtractor, createPracticeInference } from './memory-candidate-extraction.js'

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
  const uoaIdentity = source.actorContext.actionContext.uoaIdentity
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
    ...(uoaIdentity ? { uoaIdentity } : {}),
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

type MemoryJobDeps = WorkerHumanAuthorityDeps & {
    personDisplays?: import('@nessie/team-admin').LivePersonDisplayResolver
    candidateExtractor?: ConsolidationCandidateExtractor
    practiceInference?: PracticeInference
    captureConfig: CaptureConfig
    /** The memory service, built once per process; none when absent. */
    learnedMemory?: LearnedMemoryService | null
    ledgerIdentity?: LedgerIdentityService | null
    observe?: ObserveConsolidation
  }

export const subscribeMemoryConsolidation = (
  deps: Pick<WorkerCoreSubscriptionDeps, 'prisma' | 'subscribe' | 'abortSignal' | 'pool' | 'modelClient'
    | 'personDisplays' | 'ledgerIdentity' | 'humanAuthorityAdmission' | 'uoaAssuranceResolver'>,
  learnedMemory: LearnedMemoryService | null, decisionClient: CaptureConfig['decisionClient'] | null,
  practiceInference?: PracticeInference,
) => {
  const jobDeps: MemoryJobDeps = {
    prisma: deps.prisma, ledgerIdentity: deps.ledgerIdentity, practiceInference, learnedMemory,
    personDisplays: deps.personDisplays,
    humanAuthorityAdmission: deps.humanAuthorityAdmission, uoaAssuranceResolver: deps.uoaAssuranceResolver,
    captureConfig: { pool: deps.pool, modelClient: deps.modelClient, decisionClient: decisionClient ?? undefined },
  }
  deps.subscribe(MEMORY_CONSOLIDATION_TOPIC, async job => {
    await executeRunMemoryConsolidationJob(jobDeps, job.payload)
  }, { signal: deps.abortSignal })
  deps.subscribe(PRACTICE_REVIEW_TOPIC, async job => {
    await executePracticeReviewJob(jobDeps, job.payload)
  }, { signal: deps.abortSignal })
}

const memoryPerson = async (deps: MemoryJobDeps, parsed: RunMemoryConsolidateJobPayload, enabled: boolean) => {
  return deps.learnedMemory && parsed.uoaIdentity && enabled
    ? await runMemoryPerson(deps.prisma, {
      actionContext: {
        agentId: parseAgentId(parsed.source.agentId),
        channelId: parseChannelId(parsed.source.channelId),
        effectiveUserId: parseUserId(parsed.source.userId),
        requestId: parsed.origin.requestId,
        teamId: parseTeamId(parsed.source.teamId),
        uoaIdentity: parsed.uoaIdentity,
      },
      actor: { actorId: parsed.source.userId, actorType: 'user', roles: ['member'] },
      tenant: {
        organizationId: parseOrganizationId(parsed.source.organizationId),
        teamId: parseTeamId(parsed.source.teamId),
      },
    } as RunExecuteJobPayload['actorContext'], {
      agentId: parsed.source.agentId,
      channelId: parsed.source.channelId,
      runId: parsed.runId,
      teamId: parsed.source.teamId,
    })
    : null
}

const captureConfig = (deps: MemoryJobDeps, parsed: RunMemoryConsolidateJobPayload): CaptureConfig => {
  return {
    ...deps.captureConfig,
    ...(deps.personDisplays ? { personNames: async (userIds: readonly string[]) => new Map(
      (await deps.personDisplays!.resolve(deps.prisma, { userIds, organizationId: parsed.source.organizationId,
        teamId: parsed.source.teamId, ...(parsed.uoaIdentity ? { identity: parsed.uoaIdentity } : {}) }))
        .map(person => [person.userId, person.displayName])) } : {}),
  }
}

const admit = async (deps: MemoryJobDeps, parsed: RunMemoryConsolidateJobPayload,
  person: Awaited<ReturnType<typeof memoryPerson>>, practiceOnly: boolean) => {
  const service = deps.learnedMemory
  if (service && person && parsed.uoaIdentity) {
    await admitWaitingMemories(service, deps.captureConfig.pool, {
      agentId: parsed.source.agentId,
      practiceOnly,
      askerUserId: parsed.source.userId,
      identity: parsed.uoaIdentity,
      person,
      runId: parsed.runId,
      teamId: parsed.source.teamId,
    }).catch((error: unknown) => {
      console.warn(`[worker.memory] admission for ${parsed.runId} failed; the memories wait for the next run:`,
        error instanceof Error ? error.message : error)
    })
  }
}

/** A review retry can only re-open the persisted batch. It cannot extract, file or admit room memories. */
export const executePracticeReviewJob = async (deps: MemoryJobDeps, payload: unknown): Promise<void> => {
  const parsed = parseAndVerifyMemoryConsolidationJobPayload(payload)
  const person = await memoryPerson(deps, parsed, await agentMemoryEnabled(deps.prisma, parsed.source.agentId))
  const infer = deps.practiceInference ?? createPracticeInference(deps,
    { origin: parsed.origin, sourceRunId: parsed.runId }, parsed.source.agentId)
  const { published, deferred } = await drainPracticeBatch(deps, captureConfig(deps, parsed), parsed, infer,
    Boolean(person))
  if (published) await admit(deps, parsed, person, true)
  if (deferred) throw new QueueRetryAfterError('Practice review deferred.', 30_000)
}

export const executeRunMemoryConsolidationJob = async (deps: MemoryJobDeps, payload: unknown): Promise<void> => {
  deps.observe?.({ stage: 'source', code: 'checking' })
  const parsed = parseAndVerifyMemoryConsolidationJobPayload(payload)
  const capturedPersonalHistory = await deps.prisma.run.findFirst({ where: { threadId: parsed.source.threadId,
    thread: { channel: { organizationId: parsed.source.organizationId } },
    personalInferenceSnapshot: { not: Prisma.DbNull } }, select: { personalInferenceSnapshot: true } })
  if (capturedPersonalHistory) {
    deps.observe?.({ stage: 'source', code: 'personal_history' })
    return discardUnsealed(deps.prisma, parsed)
  }
  // A conversation a safeguarding case withholds teaches its agents nothing
  // more: what they would learn could surface in the member's other,
  // readable conversations (docs/standards/safeguarding-review.md).
  const withheld = await deps.prisma.safeguardingCase.count({
    where: { threadId: parsed.source.threadId, withheld: true } })
  if (withheld > 0) {
    deps.observe?.({ stage: 'source', code: 'withheld_conversation' })
    return discardUnsealed(deps.prisma, parsed)
  }
  const sourceRun = await deps.prisma.run.findFirst({ where: { id: parsed.runId,
    thread: { channel: { organizationId: parsed.source.organizationId } } },
    select: { personalInferenceSnapshot: true } })
  // Optional extraction must not read/send personal inputs through deployment decision or utility clients.
  if (!sourceRun || sourceRun.personalInferenceSnapshot != null) {
    deps.observe?.({ stage: 'source', code: sourceRun ? 'personal_history' : 'missing_run' })
    return discardUnsealed(deps.prisma, parsed)
  }
  const learnedDocumentsEnabled = await agentMemoryEnabled(deps.prisma, parsed.source.agentId)
  // Jev first: a run whose conversation holds nothing durable skips the call.
  const extractCandidates = gateCandidateExtraction(
    deps.captureConfig.decisionClient,
    parsed.origin,
    deps.candidateExtractor ?? createMemoryCandidateExtractor(
      { ledgerIdentity: deps.ledgerIdentity, prisma: deps.prisma },
      { origin: parsed.origin, sourceRunId: parsed.runId, observe: deps.observe },
    ),
  )
  const person = await memoryPerson(deps, parsed, learnedDocumentsEnabled)
  const result = await consolidateRunMemories(parsed, {
    ...captureConfig(deps, parsed),
    observe: deps.observe,
    learnedDocumentsEnabled,
    checkpoint: consolidationCheckpoint(deps.captureConfig.pool, parsed),
    savePracticeBatch: savePracticeBatch(deps.prisma, parsed),
    // Optional extraction gets one attempt. Its failure must not suppress the
    // deterministic episode or an explicit nomination already held by this run.
    extractCandidates: async input => {
      try { return await extractCandidates(input) } catch {
        console.warn('[worker.memory] Extraction unavailable', { sourceRunId: parsed.runId })
        return { candidates: [] }
      }
    },
    admitAs: person ? parsed.source.userId : null,
  })
  if (result.skippedReason === 'already_consolidated') return
  if (result.skippedReason) {
    if (result.skippedReason !== 'run_not_completed') await discardUnsealed(deps.prisma, parsed)
    console.warn(
      `[worker.memory] skipped run memory consolidation for ${parsed.runId}: ${result.skippedReason}`,
    )
    return
  }
  const completed = await deps.prisma.memoryConsolidationProgress.updateMany({
    where: { runId: parsed.runId, stage: 'sealed' }, data: { stage: 'complete' },
  })
  if (completed.count) await admit(deps, parsed, person, false)
}
