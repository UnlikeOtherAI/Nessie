import { Prisma, type PrismaClient } from '@prisma/client'
import { messageInclude, type MessageWithReactions } from './message-read-model.js'

// The message a previous attempt with this idempotency key created, if any.
export const findMessageByClientKey = async (
  prisma: PrismaClient,
  threadId: string,
  clientMessageId: string,
): Promise<MessageWithReactions | null> =>
  prisma.message.findFirst({
    where: { threadId, clientMessageId },
    include: messageInclude,
  })

// Two attempts of the same send can race past the pre-check; the unique index
// `(thread_id, client_message_id)` then rejects the loser, and the losing
// attempt replays the winner's row rather than surfacing a conflict a person
// would read as "your message failed".
export const isDuplicateClientKey = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

