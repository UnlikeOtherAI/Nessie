import type { PrismaClient } from '@prisma/client'
import type { ConversationTurnRow } from './conversation-rows.js'

/** A stored message as the conversation window's select returns it, `at` seconds into the conversation. */
export const windowTurn = (input: {
  agentId?: string
  at: number
  basisScopes?: Array<{ scopeId: string; scopeType: string }>
  content: string
  id: string
  metadata?: Record<string, string>
  rootMessageId?: string | null
}) => ({
  agent: input.agentId ? { name: 'Boron' } : null,
  agentId: input.agentId ?? null,
  basisScopes: input.basisScopes ?? [],
  content: input.content,
  createdAt: new Date(Date.UTC(2026, 9, 12, 9, 0, 0) + input.at * 1000),
  disclosureSources: [],
  id: input.id,
  metadata: input.metadata ?? null,
  onBehalfOfUserId: null,
  role: input.agentId ? 'assistant' as const : 'user' as const,
  rootMessageId: input.rootMessageId ?? null,
  thread: { channel: { id: 'channel', systemChannelType: null, type: 'standard', visibility: 'public' } },
  threadId: 'thread',
  userId: input.agentId ? null : 'person',
} satisfies ConversationTurnRow)

export type WindowTurn = ReturnType<typeof windowTurn>

export const CONVERSATION_ROLE_FILTER = {
  OR: [
    { role: { not: 'system' } },
    { role: 'system', metadata: { path: ['kind'], equals: 'coding_session_steered' } },
  ],
}

type WindowWhere = { AND?: unknown[]; OR?: Array<{ id?: string; rootMessageId?: string }> }

/**
 * A fake Prisma over one container thread's turns, answering the two windows
 * `loadConversation` reads. A `where` without `OR` is the room: every turn. One
 * with `OR` is an exchange: the root (`{ id }`) and its replies
 * (`{ rootMessageId }`) — no turn here answers a card. Each read is answered as
 * Postgres would, newest first and `take` of them, and every count and read is
 * recorded.
 */
export const fakeWindowPrisma = (turns: readonly WindowTurn[]) => {
  const counted: WindowWhere[] = []
  const rootReads: WindowWhere[] = []
  const read: Array<{ take: number; where: WindowWhere }> = []
  const matching = (where: WindowWhere) => turns.filter((turn) => !where.OR || where.OR.some((arm) =>
    arm.id === turn.id || (arm.rootMessageId !== undefined && arm.rootMessageId === turn.rootMessageId)))
  const prisma = {
    agentCard: { findMany: async () => [] },
    attachment: { findMany: async () => [] },
    message: {
      count: async ({ where }: { where: WindowWhere }) => {
        counted.push(where)
        return matching(where).length
      },
      findMany: async ({ take, where }: { take?: number; where: WindowWhere }) => {
        if (take === undefined) {
          rootReads.push(where)
          return matching(where)
        }
        read.push({ take, where })
        return matching(where).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, take)
      },
    },
  } as unknown as PrismaClient
  return { counted, prisma, read, rootReads }
}

/** `count` turns of the main chat, one second apart from `from`, ids `<prefix>-<n>`. */
export const mainChatTurns = (count: number, from: number, prefix = 'chat'): WindowTurn[] =>
  Array.from({ length: count }, (_, index) => windowTurn({
    at: from + index,
    content: `${prefix} ${index}`,
    id: `${prefix}-${index}`,
  }))
