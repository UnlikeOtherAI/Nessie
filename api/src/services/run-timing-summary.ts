import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

// Organisation-management ops read over the worker-emitted `run.timing` and
// `run.stages` TaskEvents (see worker/src/run/execute/run-timing.ts and
// run-timing-stages.ts). It answers "why was that run slow?" — queue wait vs
// setup vs each model call vs delivery — without any cost data. Bounded by
// `limit` and scoped to the caller's organization via the Task relation.
export const DEFAULT_RUN_TIMING_LIMIT = 50
export const MAX_RUN_TIMING_LIMIT = 200

const offsetMs = z.number().finite()

// The worker's `RunStageTiming`, validated where it leaves the database: a row
// written by an older or newer worker that does not match is reported as
// having no stage record rather than passed on half-read.
const RunStageAttemptSchema = z.object({
  purpose: z.enum(['main', 'utility', 'reviewer', 'follow_up_review', 'worker']).optional(),
  lane: z.enum(['local', 'cloud', 'subscription']),
  dispatchedMs: offsetMs,
  leasedMs: offsetMs.optional(),
  acceptedMs: offsetMs.optional(),
  firstFrameMs: offsetMs.optional(),
  resultMs: offsetMs,
  generationMs: z.number().finite().nonnegative().optional(),
  promptTokensByAdapter: z.record(z.string(), z.number().finite()).optional(),
  memoryBudgetTokens: z.number().finite().nonnegative().optional(),
})

export const RunStageTimingSchema = z.object({
  version: z.literal(1),
  triggerMessageAt: z.string(),
  decideClaimedMs: offsetMs.optional(),
  decidedMs: offsetMs.optional(),
  runCreatedMs: offsetMs.optional(),
  runClaimedMs: offsetMs,
  setupDoneMs: offsetMs.optional(),
  deliveryUnmeasured: z.literal(true).optional(),
  attempts: z.array(RunStageAttemptSchema),
  deliveredMs: offsetMs,
})

export type RunStageTimingRecord = z.infer<typeof RunStageTimingSchema>

export type RunTimingRow = {
  runId: string | null
  taskId: string
  outcome: string | null
  queueWaitMs: number | null
  totalMs: number | null
  inferenceMs: number | null
  inferenceCount: number | null
  toolMs: number | null
  toolCount: number | null
  /** The stage-by-stage record; null for a run recorded before it existed. */
  stages: RunStageTimingRecord | null
  recordedAt: string
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null

const payloadOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** `GET /api/v1/billing-platform/ledger/runs/timing`: the newest `limit` runs, or the one run named. */
export const RunTimingQuerySchema = z.object({
  limit: z.string().optional(),
  runId: z.string().uuid().optional(),
})

export const clampRunTimingLimit = (raw: string | undefined): number => {
  const parsed = raw ? Number.parseInt(raw, 10) : NaN
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_RUN_TIMING_LIMIT
  return Math.min(parsed, MAX_RUN_TIMING_LIMIT)
}

export const getRecentRunTimings = async (
  prisma: PrismaClient,
  organizationId: string,
  options: { limit: number; runId?: string },
): Promise<RunTimingRow[]> => {
  const task = { organizationId, ...(options.runId ? { runId: options.runId } : {}) }
  const events = await prisma.taskEvent.findMany({
    where: { eventType: 'run.timing', task },
    orderBy: { createdAt: 'desc' },
    take: options.limit,
    select: { taskId: true, payload: true, createdAt: true },
  })
  const stageEvents = events.length > 0
    ? await prisma.taskEvent.findMany({
      where: { eventType: 'run.stages', task, taskId: { in: [...new Set(events.map((event) => event.taskId))] } },
      orderBy: { createdAt: 'desc' },
      select: { payload: true },
    })
    : []
  // Newest first, so a run's latest stage record wins.
  const stagesByRun = new Map<string, RunStageTimingRecord | null>()
  for (const event of stageEvents) {
    const payload = payloadOf(event.payload)
    const runId = stringOrNull(payload['runId'])
    if (!runId || stagesByRun.has(runId)) continue
    const parsed = RunStageTimingSchema.safeParse(payload)
    stagesByRun.set(runId, parsed.success ? parsed.data : null)
  }

  return events.map((event) => {
    const payload = payloadOf(event.payload)
    const runId = stringOrNull(payload['runId'])
    return {
      runId,
      taskId: event.taskId,
      outcome: stringOrNull(payload['outcome']),
      queueWaitMs: numberOrNull(payload['queueWaitMs']),
      totalMs: numberOrNull(payload['totalMs']),
      inferenceMs: numberOrNull(payload['inferenceMs']),
      inferenceCount: numberOrNull(payload['inferenceCount']),
      toolMs: numberOrNull(payload['toolMs']),
      toolCount: numberOrNull(payload['toolCount']),
      stages: runId ? stagesByRun.get(runId) ?? null : null,
      recordedAt: event.createdAt.toISOString(),
    }
  })
}
