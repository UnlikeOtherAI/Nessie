import type { PrismaClient } from '@prisma/client'
import { buildConversationRecords } from './agent-conversation-records.js'
import { selectAgentConversationPage, type AgentConversationListInput } from './agent-conversation-selection.js'

/** The full conversation browser enriches only the shared, entitled page. */
export const listAgentConversationRecordsForUser = async (
  prisma: PrismaClient,
  input: AgentConversationListInput,
) => {
  const page = await selectAgentConversationPage(prisma, input)
  if (!page) return null
  return {
    data: await buildConversationRecords(prisma, {
      ...input,
      isOrganizationAdmin: page.isOrganizationAdmin,
      uoaIdentity: input.uoaIdentity,
      rows: page.rows,
      lastActivityByThread: page.lastActivityByThread,
      liveEntitlements: page.liveEntitlements,
    }),
    meta: page.meta,
  }
}
