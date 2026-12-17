import { Prisma } from '@prisma/client'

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
 * Not a workspace: `threads.work_kind` is NULL and no ticket or subject row
 * owns the thread. The generated column cannot be filtered through Prisma, so
 * its markers are restated here (a key that is absent or JSON null reads as
 * absent; no writer stores one as null).
 */
export const notWorkspaceThreadWhere: Prisma.ThreadWhereInput = {
  AND: [
    { ticketWork: { none: {} } },
    { internalEventSubjects: { none: {} } },
    { metadata: { path: ['internalEvent'], equals: Prisma.AnyNull } },
    { OR: [
      { metadata: { path: ['triggerId'], equals: Prisma.AnyNull } },
      { AND: [
        { metadata: { path: ['taskId'], equals: Prisma.AnyNull } },
        { metadata: { path: ['pageId'], equals: Prisma.AnyNull } },
      ] },
    ] },
  ],
}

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
