import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseChannelId, parseThreadId } from '@nessie/schemas'

/** Invalidate only the existing readable staff question card; never send provider failures to the customer. */
export const publishClientsQuestionDelivery = async (
  prisma: PrismaClient, realtime: PgRealtimeTransport, runId: string,
): Promise<void> => {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: { triggerMessageId: true } })
  if (!run?.triggerMessageId) return
  const question = await prisma.commsQuestion.findFirst({ where: { answerKickoffMessageId: run.triggerMessageId },
    select: { card: { select: { id: true, messageId: true, channelId: true, threadId: true, status: true } } } })
  if (!question) return
  const card = question.card
  await realtime.publishWs([{ kind: 'channel', channelId: parseChannelId(card.channelId) }], {
    event: 'card.updated', data: { cardId: card.id, messageId: card.messageId, status: card.status,
      threadId: parseThreadId(card.threadId) },
  })
}
