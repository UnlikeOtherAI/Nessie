import type { AgentConversationRecord } from '@nessie/schemas'

import { useAgentConversations } from '../../../../facades/agents/hooks'
import { useConversation } from '../../../../facades/threads/conversation'
import { unlistedStandingConversation } from './standing-conversation'

type AgentConversationRowsInput = {
  /** The conversation on screen, listed first while nothing has been said in it. */
  activeThreadId: string | null
  agentId: string | undefined
  pageSize?: number
  /** The newest `limit` rows, with the rest one press away at `moreHref`. */
  preview: { limit: number; moreHref: string } | null
  refetchInterval?: number | ((conversations: AgentConversationRecord[]) => number)
  /** One room's conversations only; absent, every room's. */
  roomId: string | null
  search: string
}

/**
 * What an agent's conversation list holds, however it is drawn: the rows in
 * order, the one the reader is standing in when the server does not list it
 * yet, and how they fold — a ticket's work threads under Tickets, a document
 * trigger's review threads under Documents, everything else as it comes.
 *
 * The chat column, the agent page, an agent DM's own column and the Channels
 * menu all read this, so what is listed and in what order cannot differ
 * between them.
 */
export const useAgentConversationRows = ({
  activeThreadId,
  agentId,
  pageSize,
  preview,
  refetchInterval,
  roomId,
  search,
}: AgentConversationRowsInput) => {
  const query = useAgentConversations(agentId, {
    ...(refetchInterval === undefined ? {} : { refetchInterval }),
    room: roomId
      ? { channelId: roomId, pageSize: preview?.limit ?? pageSize ?? null, search }
      : null,
  })
  const searching = search.trim().length > 0
  // The conversation on screen is listed by the server once something has
  // been said in it. Until then it is only this reader's, and only while they
  // stand in it — its record is the one the conversation header already read,
  // so asking costs nothing when it is cached (`standing-conversation.ts`).
  const activeListed = activeThreadId !== null
    && query.data.some((conversation) => conversation.id === activeThreadId)
  const standingRecord = useConversation(activeThreadId ?? undefined, {
    enabled: activeThreadId !== null && query.isSuccess && !activeListed && !searching,
  }).data
  const standing = searching ? null : unlistedStandingConversation({
    activeThreadId,
    agentId,
    listed: query.data,
    record: standingRecord,
    roomId,
  })
  const rows = standing ? [standing, ...query.data] : query.data
  const conversations = preview ? rows.slice(0, preview.limit) : rows
  const onScreen = (folded: AgentConversationRecord[]) =>
    folded.some((conversation) => conversation.id === activeThreadId)
  const tickets = conversations.filter((conversation) => conversation.ticket)
  const documents = conversations.filter((conversation) => !conversation.ticket && conversation.document)

  return {
    conversations,
    documents,
    documentsOnScreen: onScreen(documents),
    /** More than the preview shows, or more the server has not sent. */
    hasMore: preview !== null && (rows.length > preview.limit || query.hasNextPage),
    others: conversations.filter((conversation) => !conversation.ticket && !conversation.document),
    query,
    searching,
    tickets,
    ticketsOnScreen: onScreen(tickets),
  }
}
