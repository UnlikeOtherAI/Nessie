import type { PrismaClient } from '@prisma/client'
import { recallLedgerDbOf, recordRecallOutcome, type RecallOutcome } from '@nessie/memory'
import { readPostedByRunId, type AuthorizedActionContext } from '@nessie/schemas'

type ToggleUserReactionResult = {
  kind: 'created' | 'deleted' | 'not_found'
}

const userReactionWhere = (input: {
  emoji: string
  messageId: string
  userId: string
}) => ({
  messageId_userId_emoji: {
    emoji: input.emoji,
    messageId: input.messageId,
    userId: input.userId,
  },
})

/**
 * The two reactions that are outcome evidence for the memories an agent's
 * reply applied (docs/standards/agent-memories.md → "Use"): a closed,
 * structural vocabulary compared by code point, skin tone aside, never a
 * reading of what the person wrote.
 */
const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/gu
export const reactionOutcome = (emoji: string): RecallOutcome | null => {
  const bare = emoji.replace(SKIN_TONE, '').replace(/️/gu, '')
  return bare === '👍' ? 'pass' : bare === '👎' ? 'fail' : null
}

export const toggleUserReaction = async (
  prisma: PrismaClient,
  input: {
    emoji: string
    messageId: string
    /** The reacting person's organisation: an outcome is written only on its memories. */
    organizationId: string
    actorContext?: AuthorizedActionContext
    threadId: string
    userId: string
  },
): Promise<ToggleUserReactionResult> => {
  const where = userReactionWhere(input)

  return prisma.$transaction(async (tx) => {
    const message = await tx.message.findFirst({
      where: {
        deletedAt: null,
        id: input.messageId,
        threadId: input.threadId,
      },
      select: { id: true, metadata: true, role: true },
    })
    if (!message) {
      return { kind: 'not_found' }
    }

    const existing = await tx.messageReaction.findUnique({ where })

    if (existing) {
      // Taking a thumb back withdraws nothing: the first verdict on a memory stands.
      await tx.messageReaction.delete({ where })
      await tx.message.update({ where: { id: input.messageId }, data: { updatedAt: new Date() } })
      return { kind: 'deleted' }
    }

    await tx.messageReaction.create({
      data: {
        emoji: input.emoji,
        messageId: input.messageId,
        userId: input.userId,
      },
    })
    await tx.message.update({ where: { id: input.messageId }, data: { updatedAt: new Date() } })
    // A thumb on an agent's reply is the outcome of the memories the run
    // that wrote it applied; on anything else it is only a reaction.
    const outcome = reactionOutcome(input.emoji)
    const runId = message.role === 'assistant' ? readPostedByRunId(message.metadata) : null
    if (outcome && runId) {
      await recordRecallOutcome({
        reportAs: input.actorContext,
        organizationId: input.organizationId, outcome, source: 'reaction', target: { runId },
      }, recallLedgerDbOf(tx))
    }
    return { kind: 'created' }
  })
}
