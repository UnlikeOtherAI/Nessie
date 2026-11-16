import type { PrismaClient } from '@prisma/client'
import { parseRunId, type AgentRunFailureRecord } from '@nessie/schemas'
import type { DisclosureAgentVisibilityScope } from './agent-read-disclosure.js'
import { buildAccessibleRunWhere } from './agent-read-primitives.js'

type FailureReadOptions = { limit?: number; visibility?: DisclosureAgentVisibilityScope }

/** The same bounded preview candidates for the list and its About badge. */
const loadFailureCandidates = (prisma: PrismaClient, agentId: string, options?: FailureReadOptions) =>
  prisma.run.findMany({
    orderBy: { finishedAt: 'desc' },
    select: { finishedAt: true, id: true },
    take: options?.limit ?? 20,
    where: { agentId, status: 'failed', triggerDeliveryId: { not: null },
      ...buildAccessibleRunWhere(options?.visibility) },
  })

/** Count the failure preview without loading event payloads or their history. */
export const countAgentRunFailures = async (
  prisma: PrismaClient, agentId: string, visibility?: DisclosureAgentVisibilityScope,
): Promise<number> => {
  // Preserve the preview's semantics: only its newest twenty candidate runs,
  // and only candidates with a run.failed event, contribute to the badge.
  const runs = await loadFailureCandidates(prisma, agentId, { visibility })
  if (runs.length === 0) return 0
  return prisma.run.count({ where: { id: { in: runs.map(run => run.id) },
    tasks: { some: { events: { some: { eventType: 'run.failed' } } } } } })
}

/**
 * Recent unattended run failures for an agent.
 *
 * Only runs with a `triggerDeliveryId` are included — these are scheduled or
 * event-triggered runs that failed without a person watching. The failure
 * message comes from the latest `run.failed` task event on the run's task.
 */
export const loadAgentRunFailures = async (
  prisma: PrismaClient,
  agentId: string,
  options?: {
    limit?: number
    visibility?: DisclosureAgentVisibilityScope
  },
): Promise<AgentRunFailureRecord[]> => {
  const runs = await loadFailureCandidates(prisma, agentId, options)
  if (runs.length === 0) return []

  const events = await prisma.taskEvent.findMany({
    orderBy: { createdAt: 'desc' },
    where: {
      eventType: 'run.failed',
      task: { runId: { in: runs.map((run) => run.id) } },
    },
    include: { task: { select: { runId: true } } },
  })

  const eventByRunId = new Map<string, typeof events[0]>()
  for (const event of events) {
    const runId = event.task.runId
    if (runId === null) continue
    if (!eventByRunId.has(runId)) eventByRunId.set(runId, event)
  }

  return runs
    .map((run) => {
      const event = eventByRunId.get(run.id)
      if (!event) return null
      const payload =
        typeof event.payload === 'object' && event.payload !== null
          ? (event.payload as Record<string, unknown>)
          : {}
      return {
        failedAt: event.createdAt.toISOString(),
        message:
          typeof payload.message === 'string'
            ? payload.message
            : 'Run failed',
        runId: parseRunId(run.id),
      }
    })
    .filter((record): record is NonNullable<typeof record> => record !== null)
}

