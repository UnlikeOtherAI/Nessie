import { z } from 'zod'
import { AgentConversationRecordSchema } from './agent-conversations.js'

/** The Channels tree reads names, destinations, activity and grouping, never message/run content. */
export const AgentConversationSummarySchema = AgentConversationRecordSchema.pick({
  id: true,
  agentId: true,
  title: true,
  titleIsDefault: true,
  titleFrom: true,
  isGeneral: true,
  channel: true,
  lastActivityAt: true,
  unreadCount: true,
  ticket: true,
  document: true,
  source: true,
  createdAt: true,
})
export type AgentConversationSummary = z.infer<typeof AgentConversationSummarySchema>
