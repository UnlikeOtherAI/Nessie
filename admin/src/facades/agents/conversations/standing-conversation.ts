import type { AgentConversationRecord } from '@nessie/schemas'

/**
 * The conversation the reader is standing in, when the list leaves it out.
 *
 * The server lists a conversation only once something has been said in it
 * (`listAgentConversationRecordsForUser`), so the one "New conversation" just
 * opened is in no list — except to the person looking at it, who is shown it
 * here, at the top, for as long as they stay. Leaving it is what takes it
 * away; the start door hands the same thread back to them next time.
 *
 * Structural only: the record on screen is this agent's, in this room, not a
 * room's General thread, not a ticket's or a document's thread, and has no
 * activity yet. A record left over from the previous screen (`keepPreviousData`)
 * is not the one on screen and is never shown.
 */
export const unlistedStandingConversation = (input: {
  activeThreadId: string | null
  agentId: string | undefined
  listed: readonly Pick<AgentConversationRecord, 'id'>[]
  record: AgentConversationRecord | undefined
  roomId: string | null
}): AgentConversationRecord | null => {
  const { record } = input
  if (!record || input.activeThreadId === null || record.id !== input.activeThreadId) return null
  if (record.isGeneral || record.agentId !== input.agentId) return null
  if (record.lastActivityAt !== null || record.ticket || record.document) return null
  if (input.roomId !== null && record.channel.id !== input.roomId) return null
  if (input.listed.some((conversation) => conversation.id === record.id)) return null
  return record
}
