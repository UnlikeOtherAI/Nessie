import type { PrismaClient } from '@prisma/client'
import { documentReviewThreadRefOf, ticketWorkThreadRefOf, type AgentConversationRecord, type AgentConversationSummary } from '@nessie/schemas'

import { listAgentConversationRecordsForUser, loadConversationRecordForUser } from './agent-conversations.js'
import { selectAgentConversationPage, type AgentConversationListInput } from './agent-conversation-selection.js'
import { projectConversationSummary } from './agent-conversation-projection.js'
import { loadUnreadCountsByThread } from './channel-records.js'
import { loadConversationSourceViews } from './agent-conversation-source-view.js'

/**
 * A person's conversations, each naming the ticket it works when it is a
 * ticket's work thread (`AgentConversationRecord.ticket`, from the thread's
 * own `{ taskId, triggerId }` metadata that `ensureTicketWorkThread` writes),
 * so the conversation list can fold ticket threads under Tickets
 * (docs/standards/ticket-work.md → "What the project sees") — and the
 * document it reviews when it is a document trigger's review thread
 * (`AgentConversationRecord.document`, from `{ pageId, triggerId }`), folded
 * under Documents (docs/standards/document-triggers.md).
 *
 * Kept apart from `agent-conversations.ts`, which is over the size cap: these
 * are its two reads, as every door calls them, with the ticket attached from
 * one more read of the threads already on the page.
 */

const withTicketRefs = async <TRecord extends AgentConversationSummary>(
  prisma: PrismaClient,
  records: TRecord[],
): Promise<TRecord[]> => {
  if (records.length === 0) return records
  const threads = await prisma.thread.findMany({
    where: { id: { in: records.map((record) => record.id) } },
    select: { id: true, metadata: true },
  })
  const byId = new Map(threads.map((thread) => [thread.id, thread.metadata]))
  return records.map((record) => ({
    ...record,
    ticket: ticketWorkThreadRefOf(byId.get(record.id)),
    document: documentReviewThreadRefOf(byId.get(record.id)),
  }))
}

/** One conversation, by thread (`loadConversationRecordForUser`), naming its ticket. */
export const loadConversationForUser = async (
  prisma: PrismaClient,
  input: Parameters<typeof loadConversationRecordForUser>[1],
): Promise<AgentConversationRecord | null> => {
  const record = await loadConversationRecordForUser(prisma, input)
  return record ? (await withTicketRefs(prisma, [record]))[0] ?? null : null
}

/** An agent's conversations (`listAgentConversationRecordsForUser`), each naming its ticket. */
export const listAgentConversationsForUser = async (
  prisma: PrismaClient,
  input: Parameters<typeof listAgentConversationRecordsForUser>[1],
): ReturnType<typeof listAgentConversationRecordsForUser> => {
  const page = await listAgentConversationRecordsForUser(prisma, input)
  return page ? { ...page, data: await withTicketRefs(prisma, page.data) } : null
}

/** Channels tree projection: identical selection, with no message or run enrichment. */
export const listAgentConversationSummariesForUser = async (
  prisma: PrismaClient,
  input: AgentConversationListInput,
) => {
  const page = await selectAgentConversationPage(prisma, input)
  if (!page) return null
  const threadIds = page.rows.map((row) => row.id)
  const [unread, sourceViews] = await Promise.all([
    loadUnreadCountsByThread(prisma, threadIds, input.userId),
    loadConversationSourceViews(prisma, { threadIds, viewer: {
      isOrganizationAdmin: page.isOrganizationAdmin,
      organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    } }),
  ])
  return {
    data: await withTicketRefs(prisma, page.rows.map((row) => projectConversationSummary({
      agentId: row.agentId ?? input.agentId,
      row,
      lastActivityAt: page.lastActivityByThread.get(row.id) ?? null,
      unreadCount: unread.get(row.id) ?? 0,
      sourceView: sourceViews.get(row.id),
    }))),
    meta: page.meta,
  }
}
