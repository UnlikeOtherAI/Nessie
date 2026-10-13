import { Prisma, type PrismaClient } from '@prisma/client'
import { messageInclude, type MessageWithReactions } from './message-read-model.js'
import type { CreateThreadMessageInput } from './message-create-contract.js'
import { recordThoughtSteerChatSend } from './run-steering-inputs.js'

// Replay the canonical message and recover its thought-steer receipt if an
// older writer accepted it after the migration's backfill. The message already
// committed; its receipt is one guarded, atomic update and creates no new post.
export const replayMessageByClientKey = async (
  prisma: PrismaClient,
  input: Pick<CreateThreadMessageInput, 'threadId' | 'clientMessageId' | 'userId'>,
): Promise<MessageWithReactions | null> => {
  if (!input.clientMessageId) return null
  const message = await prisma.message.findFirst({
    where: { threadId: input.threadId, clientMessageId: input.clientMessageId },
    include: messageInclude,
  })
  if (message?.userId === input.userId && message.role === 'user') {
    await recordThoughtSteerChatSend(prisma, message)
  }
  return message
}

// Two attempts of the same send can race past the pre-check; the unique index
// `(thread_id, client_message_id)` then rejects the loser, and the losing
// attempt replays the winner's row rather than surfacing a conflict a person
// would read as "your message failed".
export const isDuplicateClientKey = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
