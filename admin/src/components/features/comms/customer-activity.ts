import type { CommsConversationDetail } from '@nessie/schemas'

type Detail = Pick<CommsConversationDetail, 'conversation' | 'messages'>

/**
 * When the customer last wrote to us: the newest of their messages the reader
 * holds, the conversation's latest message when it is theirs, and their
 * contact's newest message on any channel. That is all that can honestly be
 * said about a customer's activity — no network Clients connects tells a
 * business whether a customer is online or typing, so a customer never gets a
 * presence mark (docs/plans/2026-09-28-comms/inbox.md §3).
 */
export const customerLastActiveAt = ({ conversation, messages }: Detail): string | null => {
  const sightings = [
    ...messages.filter((message) => message.kind === 'inbound').map((message) => message.occurredAt),
    conversation.latestMessage?.kind === 'inbound' ? conversation.latestMessage.occurredAt : null,
    conversation.contact?.lastSeenAt ?? null,
  ]
  let latest: string | null = null
  for (const value of sightings) {
    if (value && (!latest || Date.parse(value) > Date.parse(latest))) latest = value
  }
  return latest
}
