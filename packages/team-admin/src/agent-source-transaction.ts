import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * A caller asked the agent-source contract (`agent-source-conversation.ts`) for
 * something it does not do: a conversation outside an agent's one-person DM,
 * for someone other than its person, for a source of another team (or one
 * deleted or archived), for a trigger that is not standing, or outside a
 * transaction. A programming error, not input to answer.
 */
export class AgentSourceConversationError extends Error {
  constructor(
    readonly code:
      | 'not_agent_direct_room'
      | 'not_room_person'
      | 'not_in_transaction'
      | 'not_standing'
      | 'source_outside_room',
    message: string,
  ) {
    super(message)
    this.name = 'AgentSourceConversationError'
  }
}

/**
 * An interactive transaction client has no `$transaction`; the root client
 * does. An advisory xact lock or a row lock taken on the root client would end
 * with its own statement, so the contract refuses it.
 */
export const assertTransactionClient = (db: Prisma.TransactionClient): void => {
  if (typeof (db as { $transaction?: unknown }).$transaction === 'function') {
    throw new AgentSourceConversationError('not_in_transaction', 'Call this inside prisma.$transaction.')
  }
}

/**
 * Run `work` in the caller's transaction, or in a new one when handed the root
 * client, so a write and the conversation it opens always commit together.
 */
export const inTransaction = async <T>(
  db: PrismaClient | Prisma.TransactionClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => typeof (db as { $transaction?: unknown }).$transaction === 'function'
  ? (db as PrismaClient).$transaction((tx) => work(tx))
  : work(db)
