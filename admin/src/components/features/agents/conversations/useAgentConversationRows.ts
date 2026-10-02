import type { AgentConversationRecord } from '@nessie/schemas'

import { useAgentConversations } from '../../../../facades/agents/hooks'
import { useConversation } from '../../../../facades/threads/conversation'
import { unlistedStandingConversation } from './standing-conversation'

type AgentConversationRowsInput = {
  /** The conversation on screen, listed first while nothing has been said in it. */
  activeThreadId: string | null
  agentId: string | undefined
  /**
   * How many of the rows loaded so far to list, or a function of them for a
   * list that decides by what it holds (the Channels menu's recent window).
   * Absent, every row loaded is listed and the caller pages.
   */
  limit?: number | ((loaded: AgentConversationRecord[]) => number) | null
  hideEmptyRooms?: boolean
  pageSize?: number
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
 * menu (in Tree) all read this, so what is listed and in what order cannot
 * differ between them.
 */
export const useAgentConversationRows = ({
  activeThreadId,
  agentId,
  hideEmptyRooms = false,
  limit: requestedLimit = null,
  pageSize,
  refetchInterval,
  roomId,
  search,
}: AgentConversationRowsInput) => {
  const query = useAgentConversations(agentId, {
    ...(refetchInterval === undefined ? {} : { refetchInterval }),
    room: roomId || pageSize !== undefined || search
      ? { channelId: roomId, pageSize: pageSize ?? null, search }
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
  const visible = hideEmptyRooms
    ? query.data.filter((row) => !row.isGeneral || row.lastActivityAt !== null) : query.data
  const rows = standing ? [standing, ...visible] : visible
  const limit = typeof requestedLimit === 'function' ? requestedLimit(rows) : requestedLimit
  const conversations = limit === null ? rows : rows.slice(0, limit)
  const onScreen = (folded: AgentConversationRecord[]) =>
    folded.some((conversation) => conversation.id === activeThreadId)
  const tickets = conversations.filter((conversation) => conversation.ticket)
  const documents = conversations.filter((conversation) => !conversation.ticket && conversation.document)

  return {
    conversations,
    documents,
    documentsOnScreen: onScreen(documents),
    /** More than `limit` lists, or more the server has not sent. */
    hasMore: limit !== null && (rows.length > limit || query.hasNextPage),
    /** How many rows are listed, when the list is cut; null when it is not. */
    limit,
    /** Every row loaded so far, listed or not. */
    loaded: rows.length,
    others: conversations.filter((conversation) => !conversation.ticket && !conversation.document),
    query,
    searching,
    tickets,
    ticketsOnScreen: onScreen(tickets),
  }
}
