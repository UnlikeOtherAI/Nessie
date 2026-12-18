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
 * Hold a live agent's row before any of its triggers: `deleteAgent` takes the
 * agent first and its triggers after, and a conversation opened for a trigger
 * names the agent, so a write that locked the trigger first would then wait
 * for the agent while the delete waits for the trigger. Every write that may
 * open a conversation for an existing trigger (a move, an edit, the reconcile)
 * calls this before it locks one. False once the agent is deleted: its
 * triggers went with it.
 */
export const lockLiveAgent = async (tx: Prisma.TransactionClient, agentId: string): Promise<boolean> =>
  (await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM agents WHERE id = ${agentId}::uuid AND deleted_at IS NULL FOR KEY SHARE`).length > 0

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
