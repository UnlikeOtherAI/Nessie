import { thoughtOfRecord } from '@nessie/memory'
import { buildChannelMessagePath } from '@nessie/schemas'
import type { AgentMemoryItem, RememberRevision } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

type EvidenceView = NonNullable<AgentMemoryItem['learning']>
const REASONS = new Set(['passed_in_runs', 'failed_in_run', 'failed_trial', 'marked_reliable',
  'marked_unreliable', 'corrected', 'forgotten'])
export const memoryStateReason = (code: unknown): EvidenceView['stateReason'] =>
  typeof code === 'string' && REASONS.has(code) ? code as EvidenceView['stateReason'] : null

/** Only product-specific use evidence is read locally; lifecycle state comes from the current revision. */
export const learnedRevisionView = async (prisma: PrismaClient,
  revision: RememberRevision, organizationId: string, teamId: string, canEdit: boolean, allowed: ReadonlySet<string>,
): Promise<EvidenceView | undefined> => {
  if (!['procedure', 'template', 'example'].includes(revision.role)) return undefined
  const id = thoughtOfRecord(revision.recordId)
  const thought = id ? await prisma.thought.findFirst({ where: { id, organizationId, teamId, deletedAt: null },
    select: { appliedCount: true, passedCount: true, failedCount: true,
      recalls: { where: { appliedAt: { not: null } }, orderBy: { appliedAt: 'desc' }, take: 1, select: { runId: true } } } }) : null
  const last = id ? await lastSuccessfulMemoryRun(prisma, id, allowed) : null
  const retired = ['superseded', 'tombstoned'].includes(revision.state)
  const requiresTrials = revision.risk === 'consequential_write' && revision.state !== 'active'
  return { lastSuccessfulRunHref: last?.href ?? null, applied: thought?.appliedCount ?? 0,
    passed: thought?.passedCount ?? 0, failed: thought?.failedCount ?? 0,
    lastAppliedRunId: thought?.recalls[0]?.runId ?? null,
    canSetReliable: canEdit && !retired && !requiresTrials,
    reliableRefusal: !canEdit ? 'write_denied' : retired ? 'retired' : requiresTrials ? 'requires_trials' : null,
    stateReason: memoryStateReason(revision.stateReason?.code) }
}

/** Only link to successful runs whose conversation the current viewer may open. */
export const lastSuccessfulMemoryRun = async (
  prisma: PrismaClient, thoughtId: string, allowed: ReadonlySet<string>,
) => {
  const rows = await prisma.thoughtRecall.findMany({ where: { thoughtId, outcome: 'pass', appliedAt: { not: null },
    runId: { not: null } }, orderBy: { appliedAt: 'desc' }, take: 20, select: { runId: true } })
  const runs = await prisma.run.findMany({ where: { id: { in: rows.flatMap(row => row.runId ?? []) },
    status: 'completed' }, select: { id: true, triggerMessageId: true, replyRootMessageId: true,
    threadId: true, thread: { select: { channelId: true, channel: { select: { deletedAt: true } } } } } })
  const run = rows.map(row => runs.find(candidate => candidate.id === row.runId))
    .find(row => row?.triggerMessageId && row.thread.channel?.deletedAt === null
      && allowed.has(`channel:${row.thread.channelId}`))
  return run?.triggerMessageId ? { id: run.id, href: buildChannelMessagePath({ channelId: run.thread.channelId,
    threadId: run.threadId, messageId: run.triggerMessageId, rootMessageId: run.replyRootMessageId }) } : null
}
