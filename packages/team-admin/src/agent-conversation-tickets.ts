import type { PrismaClient } from '@prisma/client'

import { selectAgentConversationPage, type AgentConversationListInput } from './agent-conversation-selection.js'
import { projectConversationSummary } from './agent-conversation-projection.js'
import { loadUnreadCountsByThread } from './channel-records.js'
import { loadConversationSourceViews } from './agent-conversation-source-view.js'

// Ticket and document grouping now come from the same authorised row as
// the title, for the single read, full list and compact Channels tree.
export {
  listAgentConversationRecordsForUser as listAgentConversationsForUser,
  loadConversationRecordForUser as loadConversationForUser,
} from './agent-conversations.js'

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
    loadConversationSourceViews(prisma, { rows: page.rows, viewer: {
      isOrganizationAdmin: page.isOrganizationAdmin,
      organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    } }),
  ])
  return {
    data: page.rows.map((row) => projectConversationSummary({
      agentId: row.agentId ?? input.agentId,
      row,
      lastActivityAt: page.lastActivityByThread.get(row.id) ?? null,
      unreadCount: unread.get(row.id) ?? 0,
      sourceView: sourceViews.get(row.id),
    })),
    meta: page.meta,
  }
}
