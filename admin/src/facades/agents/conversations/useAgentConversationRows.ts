import { AgentConversationSummarySchema, type AgentConversationRecord, type AgentConversationSummary } from '@nessie/schemas'

import { useAgentConversations } from '../hooks'
import { useConversation } from '../../threads/conversation'
import { unlistedStandingConversation } from './standing-conversation'
import { conversationRowWindow } from './conversation-row-window'
import { ONGOING_PAGE_SIZE } from './ongoing-window'
import { useSidebarConversations } from '../sidebar-conversations'

export type WorkFoldKind = 'ticket' | 'document' | 'event'

/**
 * One fold of workspace threads, on the agent's Activity page: its rows and
 * the query that loads, pages and counts them.
 */
export type WorkFold = {
  kind: WorkFoldKind
  rows: AgentConversationRecord[]
  onScreen: boolean
  query: ReturnType<typeof useAgentConversations>
}

/**
 * Which list is being drawn (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors):
 *
 * - `dm`: an agent DM's own list, Classic's column. **Ongoing** above, the
 *   conversations a source reports into, and the chats paging on their own
 *   below. No workspace folds: a ticket's or a document's work is reached
 *   from its card, the ticket, the document and the agent's Activity page.
 * - `all`: every conversation, with ticket work, document reviews and event
 *   subjects each folded from a read of its own (the Activity page, and the
 *   rail's panel beside a room).
 * - `tickets`: one project's ticket work, as a project conversation's Tickets
 *   tab lists it, from wherever it lives.
 */
export type ConversationListShape =
  | { kind: 'dm' }
  | { kind: 'all' }
  | { kind: 'tickets'; projectId: string }

const EVERY_CONVERSATION: ConversationListShape = { kind: 'all' }

type AgentConversationRowsInput = {
  /** The conversation on screen, listed first while nothing has been said in it. */
  activeThreadId: string | null
  agentId: string | undefined
  /**
   * How many of the rows loaded so far to list, or a function of them for a
   * list that decides by what it holds. Absent, every row loaded is listed
   * and the caller pages.
   */
  limit?: number | ((loaded: AgentConversationRecord[]) => number) | null
  hideEmptyRooms?: boolean
  pageSize?: number
  refetchInterval?: number | ((conversations: AgentConversationRecord[]) => number)
  /** One room's conversations only; absent, every room's. */
  roomId: string | null
  search: string
  shape?: ConversationListShape
}

/**
 * What an agent's conversation list holds, however it is drawn: the rows in
 * order, the one the reader is standing in when the server does not list it
 * yet, the DM's Ongoing section, and the Activity page's folds.
 *
 * The rich browser and the Channels tree share the standing-thread, window and
 * Ongoing rules here, so selection cannot diverge between their records.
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
  shape = EVERY_CONVERSATION,
}: AgentConversationRowsInput) => {
  const dm = shape.kind === 'dm'
  const projectId = shape.kind === 'tickets' ? shape.projectId : null
  const refetch = refetchInterval === undefined ? {} : { refetchInterval }
  const query = useAgentConversations(agentId, {
    ...refetch,
    room: projectId !== null
      ? { channelId: null, pageSize: pageSize ?? null, search, work: 'ticket', projectId }
      : roomId || pageSize !== undefined || search || dm
        ? { channelId: roomId, pageSize: pageSize ?? null, search, ...(dm ? { bound: 'exclude' as const } : {}) }
        : null,
  })
  // The DM's Ongoing section is the same list narrowed by the server to what
  // a source reports into; the chats above leave those out, so each pages whole.
  const ongoingQuery = useAgentConversations(agentId, {
    ...refetch,
    enabled: dm,
    room: { bound: 'only', channelId: roomId, pageSize: ONGOING_PAGE_SIZE, search },
  })
  // Ticket work, document reviews and event subjects are workspaces the server
  // leaves out of a conversation list. On the Activity page each fold is its
  // own query, filtered, paged and counted by the server.
  const folding = shape.kind === 'all' && roomId === null
  const workRoom = (work: WorkFoldKind) => ({ channelId: null, pageSize: pageSize ?? null, search, work })
  const ticketQuery = useAgentConversations(agentId, { enabled: folding, room: workRoom('ticket') })
  const documentQuery = useAgentConversations(agentId, { enabled: folding, room: workRoom('document') })
  const eventQuery = useAgentConversations(agentId, { enabled: folding, room: workRoom('event') })
  const searching = search.trim().length > 0
  // The conversation on screen is listed by the server once something has
  // been said in it. Until then it is only this reader's, and only while they
  // stand in it — its record is the one the conversation header already read,
  // so asking costs nothing when it is cached (`standing-conversation.ts`).
  const listed = dm ? [...query.data, ...ongoingQuery.data] : query.data
  const activeListed = activeThreadId !== null && listed.some((conversation) => conversation.id === activeThreadId)
  const standingRecord = useConversation(activeThreadId ?? undefined, {
    enabled: activeThreadId !== null && projectId === null && query.isSuccess && (!dm || ongoingQuery.isSuccess)
      && !activeListed && !searching,
  }).data
  const standing = searching || projectId !== null ? null : unlistedStandingConversation({
    activeThreadId,
    admitBound: dm,
    agentId,
    listed,
    record: standingRecord,
    roomId,
  })
  // A conversation something already reports into stands in Ongoing, even before it has spoken.
  const standingOngoing = dm && standing !== null && standing.source !== null
  const visible = hideEmptyRooms
    ? query.data.filter((row) => !row.isGeneral || row.lastActivityAt !== null) : query.data
  const rows = standing && !standingOngoing ? [standing, ...visible] : visible
  const window = conversationRowWindow({ rows, limit: requestedLimit, hasNextPage: query.hasNextPage })
  const ongoing = dm
    ? { query: ongoingQuery, rows: standing && standingOngoing ? [standing, ...ongoingQuery.data] : ongoingQuery.data }
    : null
  const fold = (kind: WorkFoldKind, foldQuery: typeof query): WorkFold => ({
    kind, rows: foldQuery.data, onScreen: foldQuery.data.some((row) => row.id === activeThreadId), query: foldQuery,
  })
  const folds = folding ? [fold('ticket', ticketQuery), fold('document', documentQuery), fold('event', eventQuery)] : []
  return { ...window, folds, ongoing, query, searching }
}

/**
 * The menu's (Tree's) rows, by the same standing-thread, window and Ongoing
 * rules, from the explicit summary record: the chats a window at a time, and
 * the Ongoing section read on its own.
 */
export const useSidebarConversationRows = (input: {
  activeThreadId: string | null
  agentId: string
  channelId: string
  pageSize: number
  limit: (rows: AgentConversationSummary[]) => number
}) => {
  const query = useSidebarConversations(input.agentId, input.channelId, input.pageSize, 'exclude')
  const ongoingQuery = useSidebarConversations(input.agentId, input.channelId, ONGOING_PAGE_SIZE, 'only')
  const listed = [...query.data, ...ongoingQuery.data]
  const activeListed = listed.some((row) => row.id === input.activeThreadId)
  const standingRecord = useConversation(input.activeThreadId ?? undefined, {
    enabled: input.activeThreadId !== null && query.isSuccess && ongoingQuery.isSuccess && !activeListed,
  }).data
  const standing = unlistedStandingConversation({
    activeThreadId: input.activeThreadId, admitBound: true, agentId: input.agentId, listed,
    record: standingRecord, roomId: input.channelId,
  })
  const summary = standing ? AgentConversationSummarySchema.parse(standing) : null
  const standingOngoing = summary !== null && summary.source !== null
  const rows = summary && !standingOngoing ? [summary, ...query.data] : query.data
  const ongoingRows = summary && standingOngoing ? [summary, ...ongoingQuery.data] : ongoingQuery.data
  return {
    ...conversationRowWindow({ limit: input.limit, rows, hasNextPage: query.hasNextPage }),
    ongoing: { query: ongoingQuery, rows: ongoingRows },
    query,
  }
}
