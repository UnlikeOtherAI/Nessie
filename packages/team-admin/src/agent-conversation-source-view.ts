import { Prisma, type PrismaClient } from '@prisma/client'
import {
  parseProjectId, type AgentConversationSource, type AgentConversationSourceKind,
} from '@nessie/schemas'

import { isStandingTrigger, sourceTriggerCandidateSelect, standingTriggerWhere } from './agent-source-trigger.js'
import { triggerReportThreadId } from './agent-trigger-route.js'
import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'

/**
 * What reports into each conversation on a page, as one reader may see it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract", D2 "Access"). The record's `source` and its projected title both
 * come from here.
 *
 * - A conversation's source is a binding row, or a live standing trigger whose
 *   route (`report_thread_id ?? target_thread_id`) is it. With several, the one
 *   that spoke last: a trigger by its newest run in that conversation; a
 *   binding, which runs nothing of its own there, by when it was made.
 * - A project is named, and its id given, only when this reader may open it
 *   now (`listAccessibleProjectIds`), read on every list: a reader removed from
 *   the project sees "Project work" and no id.
 * - General is the room's own thread and has no source.
 */

/** The English label a conversation's kind is read as when nothing names it, for agents' tools. */
export const CONVERSATION_SOURCE_LABELS: Record<AgentConversationSourceKind, string> = {
  schedule: 'Scheduled updates',
  event: 'Event updates',
  project: 'Project work',
  workflow: 'Workflow updates',
  crm_watches: 'Watched records',
  newsletter_subscribers: 'Newsletter subscribers',
}

export type ConversationSourceView = {
  source: AgentConversationSource
  /** The bound project's current name, when this reader may open it now. */
  projectName: string | null
}

type Candidate = { at: number; view: ConversationSourceView }

const triggerKind = (type: string): AgentConversationSourceKind =>
  type === 'scheduled' || type === 'interval' ? 'schedule' : 'event'

/** The newest run of each (thread, trigger) among these threads. */
const loadLastTriggerRuns = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  threadIds: readonly string[],
): Promise<Map<string, number>> => {
  const rows = await prisma.$queryRaw<Array<{ thread_id: string; trigger_id: string; at: Date }>>(Prisma.sql`
    SELECT r.thread_id, r.trigger_id, MAX(r.created_at) AS at
    FROM runs r
    WHERE r.thread_id IN (${Prisma.join(threadIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND r.trigger_id IS NOT NULL
    GROUP BY r.thread_id, r.trigger_id`)
  return new Map(rows.map((row) => [`${row.thread_id}:${row.trigger_id}`, row.at.getTime()]))
}

export const loadConversationSourceViews = async (
  prisma: PrismaClient,
  input: { threadIds: readonly string[]; viewer: ProjectViewer | null },
): Promise<Map<string, ConversationSourceView>> => {
  const threadIds = [...new Set(input.threadIds)]
  if (threadIds.length === 0) return new Map()
  const [conversations, bindings, triggers, lastRuns] = await Promise.all([
    prisma.thread.findMany({ where: { id: { in: threadIds }, agentId: { not: null } }, select: { id: true } }),
    prisma.agentConversationBinding.findMany({
      where: { threadId: { in: threadIds } },
      select: { threadId: true, kind: true, projectId: true, createdAt: true, project: { select: { name: true } } },
    }),
    prisma.agentTrigger.findMany({
      where: { AND: [standingTriggerWhere(), { OR: [
        { reportThreadId: { in: threadIds } },
        { reportThreadId: null, targetThreadId: { in: threadIds } },
      ] }] },
      select: { ...sourceTriggerCandidateSelect, id: true, createdAt: true, reportThreadId: true, targetThreadId: true },
    }),
    loadLastTriggerRuns(prisma, threadIds),
  ])
  const isConversation = new Set(conversations.map((thread) => thread.id))
  const readableProjects = input.viewer && bindings.some((binding) => binding.projectId)
    ? new Set(await listAccessibleProjectIds(prisma, input.viewer))
    : new Set<string>()

  const candidates: Array<{ threadId: string } & Candidate> = []
  for (const binding of bindings) {
    const readable = binding.projectId !== null && readableProjects.has(binding.projectId)
    candidates.push({
      threadId: binding.threadId,
      at: binding.createdAt.getTime(),
      view: {
        source: {
          kind: binding.kind as AgentConversationSourceKind,
          ...(readable && binding.projectId ? { projectId: parseProjectId(binding.projectId) } : {}),
        },
        projectName: readable ? binding.project?.name ?? null : null,
      },
    })
  }
  for (const trigger of triggers) {
    const threadId = triggerReportThreadId(trigger)
    if (!threadId || !isStandingTrigger(trigger)) continue
    candidates.push({
      threadId,
      at: lastRuns.get(`${threadId}:${trigger.id}`) ?? trigger.createdAt.getTime(),
      view: { source: { kind: triggerKind(trigger.type) }, projectName: null },
    })
  }

  const views = new Map<string, Candidate>()
  for (const candidate of candidates) {
    if (!isConversation.has(candidate.threadId)) continue
    const current = views.get(candidate.threadId)
    if (!current || candidate.at > current.at) views.set(candidate.threadId, candidate)
  }
  return new Map([...views].map(([threadId, candidate]) => [threadId, candidate.view]))
}
