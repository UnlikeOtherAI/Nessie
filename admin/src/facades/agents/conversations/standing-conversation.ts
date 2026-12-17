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
 * The same holds for a conversation something reports into (`admitBound`, the
 * DM's Ongoing section): Ongoing pages, so the one on screen may have spoken
 * and still sit past the page loaded. It is shown at the top of Ongoing until
 * its own page arrives, and then only there.
 *
 * Structural only: the record on screen is this agent's, in this room, not a
 * room's General thread, not a ticket's or a document's thread, and has no
 * activity yet unless it is bound and bound records are admitted. A record
 * left over from the previous screen (`keepPreviousData`) is not the one on
 * screen and is never shown.
 */
export const unlistedStandingConversation = (input: {
  activeThreadId: string | null
  /** Admit a conversation a source reports into even once it has spoken: the list pages Ongoing. */
  admitBound?: boolean
  agentId: string | undefined
  listed: readonly Pick<AgentConversationRecord, 'id'>[]
  record: AgentConversationRecord | undefined
  roomId: string | null
}): AgentConversationRecord | null => {
  const { record } = input
  if (!record || input.activeThreadId === null || record.id !== input.activeThreadId) return null
  if (record.isGeneral || record.agentId !== input.agentId) return null
  if (record.ticket || record.document) return null
  if (record.lastActivityAt !== null && !(input.admitBound && record.source !== null)) return null
  if (input.roomId !== null && record.channel.id !== input.roomId) return null
  if (input.listed.some((conversation) => conversation.id === record.id)) return null
  return record
}
