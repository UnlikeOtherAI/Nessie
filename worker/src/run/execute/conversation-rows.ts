import type { Prisma, PrismaClient } from '@prisma/client'
import { conversationWindowSize } from './conversation-window.js'
import { ticketWorkConversationWhere } from './ticket-work-setup.js'

export type ConversationScope = {
  threadId: string
  /** An automatic email reply reads only its provider arrival, never old chat or arriving private turns. */
  withholdConversation?: boolean
  /**
   * A `ticket.work` run's agent: the conversation is then only that agent's
   * own replies and the steer messages people who can edit the board wrote in
   * the work thread (`ticketWorkConversationWhere`).
   */
  ticketWorkAgentId?: string
}

/** What a run reads of each message in its conversation. */
export const CONVERSATION_TURN_SELECT = {
  id: true,
  content: true,
  createdAt: true,
  role: true,
  rootMessageId: true,
  threadId: true,
  agentId: true,
  metadata: true,
  onBehalfOfUserId: true,
  userId: true,
  // Live agent name — resolved via the FK join at run time, so an agent
  // rename is always reflected and no stale name is ever baked into the
  // prompt path.
  agent: { select: { name: true } },
  basisScopes: { select: { scopeType: true, scopeId: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  thread: {
    select: {
      channel: { select: { id: true, systemChannelType: true, type: true, visibility: true } },
    },
  },
} satisfies Prisma.MessageSelect

export type ConversationTurnRow = Prisma.MessageGetPayload<{ select: typeof CONVERSATION_TURN_SELECT }>

/**
 * Every message a run reads of its conversation: the container thread, every
 * reply thread in it included, less `system` rows — a PA scheduled kickoff
 * prompt and the like, which never leak into a transcript; the run receives
 * its own prompt directly. A `ticket.work` run is narrowed to its own work.
 */
export const roomConversationWhere = (scope: ConversationScope) => ({
  threadId: scope.threadId,
  deletedAt: null,
  AND: [
    {
      OR: [
        { role: { not: 'system' as const } },
        { role: 'system' as const, metadata: { path: ['kind'], equals: 'coding_session_steered' } },
      ],
    },
    ...(scope.ticketWorkAgentId ? [ticketWorkConversationWhere(scope.ticketWorkAgentId)] : []),
  ],
  ...(scope.withholdConversation ? { id: { in: [] as string[] } } : {}),
})

/**
 * The turns a run reads, before disclosure: two windows, one transcript.
 *
 * The *room window* is the run's conversation (`roomConversationWhere`).
 * A run answering in a reply thread also reads that *exchange window*: the
 * root, its replies, and a main-chat message that answered one of its cards (a
 * typed reply to a waiting card stays where the person wrote it, and the run
 * that card resumes must still read it). The room window alone would drop the
 * exchange in any busy room; the exchange alone is blind to the room. A
 * `ticket.work` run narrows both alike.
 *
 * Each window is sized from its own count (`conversation-window.ts`), so each
 * keeps its first message between advances. The union is deduplicated by id
 * and ordered by time; a tie keeps the order the reads returned.
 */
export const readConversationWindows = async (
  prisma: PrismaClient,
  input: ConversationScope & { exchangeRootMessageId?: string | undefined },
): Promise<ConversationTurnRow[]> => {
  const room = roomConversationWhere(input)
  const readWindow = async (where: Prisma.MessageWhereInput) => {
    const total = await prisma.message.count({ where })
    const newestFirst = await prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: CONVERSATION_TURN_SELECT,
      take: conversationWindowSize(total),
    })
    return newestFirst.reverse()
  }
  const root = input.exchangeRootMessageId
  const exchange = root ? [{ id: root }, { rootMessageId: root }] : null
  const [roomTurns, exchangeTurns] = await Promise.all([
    readWindow(room),
    exchange
      ? readWindow({ ...room, OR: [...exchange, { agentCardResponses: { some: { message: { OR: exchange } } } }] })
      : Promise.resolve([]),
  ])
  const byId = new Map([...roomTurns, ...exchangeTurns].map((turn) => [turn.id, turn] as const))
  const ordered = [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  return withReplyRoots(prisma, input, ordered)
}

/** Read the original question even when only a recent reply fits in the window.
 * Use the room predicate, then admit root and reply through the same disclosure
 * pass. A reference never widens a ticket's scope or resurrects a deleted row. */
export const withReplyRoots = async (
  prisma: PrismaClient, scope: ConversationScope, rows: ConversationTurnRow[], known: readonly string[] = [],
): Promise<ConversationTurnRow[]> => {
  if (scope.withholdConversation || !rows.some(row => row.rootMessageId)) return rows
  const seen = new Set([...known, ...rows.map(row => row.id)])
  const missing = new Set(rows.flatMap(row =>
    row.rootMessageId && !seen.has(row.rootMessageId) ? [row.rootMessageId] : []))
  if (!missing.size) return rows
  const roots = await prisma.message.findMany({
    where: { ...roomConversationWhere(scope), OR: [...missing].map(id => ({ id })) },
    select: CONVERSATION_TURN_SELECT,
  })
  return [...roots, ...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}
