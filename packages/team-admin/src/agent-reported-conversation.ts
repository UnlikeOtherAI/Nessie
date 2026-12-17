import type { Prisma } from '@prisma/client'

import type { PrismaLike } from './agent-conversation-access.js'
import { isStandingTrigger, standingTriggerWhere, type SourceTriggerCandidate } from './agent-source-trigger.js'
import { triggerReportThreadId } from './agent-trigger-route.js'

/**
 * Does something report into this conversation
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract")? A binding names it, or a standing trigger's route
 * (`report_thread_id ?? target_thread_id`) is it. A pending one-off or a manual
 * trigger does not make a chat a standing conversation. One answer for the
 * conversation lists' `source`. Automatic naming asks a narrower question
 * (`automaticTitleThreadWhere`).
 */

/** The rows `isReportedInto` reads for one thread. */
export type ReportedIntoFacts = {
  bindings: ReadonlyArray<{ threadId: string }>
  triggers: ReadonlyArray<SourceTriggerCandidate & { reportThreadId: string | null; targetThreadId: string | null }>
}

export const isReportedInto = (threadId: string, facts: ReportedIntoFacts): boolean =>
  facts.bindings.some((binding) => binding.threadId === threadId)
  || facts.triggers.some((trigger) => isStandingTrigger(trigger) && triggerReportThreadId(trigger) === threadId)

/** `isReportedInto` for the database, over a thread. */
export const reportedIntoThreadWhere = (): Prisma.ThreadWhereInput => ({
  OR: [
    { conversationBindings: { some: {} } },
    { triggerReports: { some: standingTriggerWhere() } },
    { triggerTargets: { some: { AND: [{ reportThreadId: null }, standingTriggerWhere()] } } },
  ],
})

export const isThreadReportedInto = async (db: PrismaLike, threadId: string): Promise<boolean> =>
  await db.thread.count({ where: { id: threadId, AND: [reportedIntoThreadWhere()] } }) > 0

/**
 * Not a workspace: `threads.work_kind` is NULL. The generated column is
 * computed from the marker every workspace writer stores
 * (`ensureTicketWorkThread`, `ensureSubjectThread`, the document review
 * thread), and every `agent_ticket_work` and `agent_trigger_subject_threads`
 * row names a thread one of those writers made, so the column alone says what
 * the metadata and the ownership tables said, on an index.
 */
export const notWorkspaceThreadWhere: Prisma.ThreadWhereInput = { workKind: null }

/**
 * The thread `threadId` if automatic naming may title it: a conversation with
 * an agent that is not a workspace, that no binding names, and that no
 * standing trigger was given as a conversation of its own (a report thread
 * that differs from its target). Such a conversation's label depends on who
 * reads it. A chat where someone said "post it here", or that an older
 * trigger reports into at its target, is still the person's own chat and is
 * named from what they wrote. A person's own rename is not automatic and is
 * not held to this.
 */
export const automaticTitleThreadWhere = (threadId: string): Prisma.ThreadWhereInput => ({
  AND: [
    { id: threadId, agentId: { not: null } },
    notWorkspaceThreadWhere,
    { conversationBindings: { none: {} } },
    { triggerReports: { none: { AND: [
      standingTriggerWhere(),
      { OR: [{ targetThreadId: null }, { targetThreadId: { not: threadId } }] },
    ] } } },
  ],
})
