import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'

import { messageInclude, type MessageWithReactions } from './message-read-model.js'

/** A retry can replay only a message readable through this original Team source. */
export const findMessageByClientKey = async (
  prisma: PrismaClient,
  threadId: string,
  clientMessageId: string,
): Promise<MessageWithReactions | null> => {
  const original = await freshTeamAuthority()
  const message = await prisma.message.findFirst({
    where: { threadId, clientMessageId },
    include: messageInclude,
  })
  await original.refresh()
  return message
}

/** The losing concurrent send reads the committed winner through the same scope. */
export const isDuplicateClientKey = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
