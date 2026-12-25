import { z } from 'zod'

/**
 * `PUT /api/v1/agents/:agentId/member-conversations`: whether the people of a
 * shared agent's team may each open their own one-to-one chat with it
 * (docs/standards/agent-member-conversations.md).
 */
export const AgentMemberConversationsUpdateSchema = z.object({ allowed: z.boolean() }).strict()
export type AgentMemberConversationsUpdate = z.infer<typeof AgentMemberConversationsUpdateSchema>

export const AgentMemberConversationsSchema = z.object({
  agentId: z.string().uuid(),
  allowed: z.boolean(),
})
export type AgentMemberConversations = z.infer<typeof AgentMemberConversationsSchema>
