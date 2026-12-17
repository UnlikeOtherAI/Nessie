import { AgentConversationSummarySchema, type AgentConversationRecord, type AgentConversationSummary } from '@nessie/schemas'

import { useAgentConversations } from '../hooks'
import { useConversation } from '../../threads/conversation'
import { unlistedStandingConversation } from './standing-conversation'
import { conversationRowWindow } from './conversation-row-window'
import { useSidebarConversations } from '../sidebar-conversations'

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
 * The rich browser and the Channels tree share the standing-thread and window
 * rules here, so selection and folding cannot diverge between their records.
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
  // Ticket work and document reviews are workspaces the server leaves out of
  // a conversation list; across every room (the agent's Activity page) their
  // folds are read on their own, filtered by the server
  // (docs/plans/2026-12-17-agent-conversation-organisation.md → D2).
  const workRoom = (work: 'ticket' | 'document') => ({ channelId: null, pageSize: pageSize ?? null, search, work })
  const ticketQuery = useAgentConversations(agentId, { enabled: roomId === null, room: workRoom('ticket') })
  const documentQuery = useAgentConversations(agentId, { enabled: roomId === null, room: workRoom('document') })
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
  const window = conversationRowWindow({ activeThreadId, rows, limit: requestedLimit, hasNextPage: query.hasNextPage })
  if (roomId !== null) return { ...window, query, searching }
  const tickets = ticketQuery.data
  const documents = documentQuery.data.filter((row) => !row.ticket)
  return {
    ...window,
    tickets,
    documents,
    ticketsOnScreen: tickets.some((row) => row.id === activeThreadId),
    documentsOnScreen: documents.some((row) => row.id === activeThreadId),
    query,
    searching,
  }
}

/** The menu uses the same standing-thread and grouping rules with its explicit summary record. */
export const useSidebarConversationRows = (input: {
  activeThreadId: string | null
  agentId: string
  channelId: string
  pageSize: number
  limit: (rows: AgentConversationSummary[]) => number
}) => {
  const query = useSidebarConversations(input.agentId, input.channelId, input.pageSize)
  const activeListed = query.data.some((row) => row.id === input.activeThreadId)
  const standingRecord = useConversation(input.activeThreadId ?? undefined, {
    enabled: input.activeThreadId !== null && query.isSuccess && !activeListed,
  }).data
  const standing = unlistedStandingConversation({
    activeThreadId: input.activeThreadId, agentId: input.agentId, listed: query.data,
    record: standingRecord, roomId: input.channelId,
  })
  const rows = standing ? [AgentConversationSummarySchema.parse(standing), ...query.data] : query.data
  return {
    ...conversationRowWindow({ ...input, rows, hasNextPage: query.hasNextPage }),
    query,
  }
}
