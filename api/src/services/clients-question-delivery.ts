import type { PrismaClient } from '@prisma/client'
import type { AgentCardPresenter } from '@nessie/schemas'

/** Staff-card readback only: no raw error, private run transcript or customer/provider details leave this projection. */
export const clientsQuestionDelivery = async (
  prisma: PrismaClient, cardId: string,
): Promise<AgentCardPresenter['clientsQuestionDelivery']> => {
  const question = await prisma.commsQuestion.findUnique({ where: { cardId } })
  if (!question?.answeredAt) return undefined
  const run = question.answerRecoveryRunId
    ? await prisma.run.findUnique({ where: { id: question.answerRecoveryRunId }, select: { id: true, status: true } })
    : question.answerKickoffMessageId ? await prisma.run.findFirst({ where: {
      triggerMessageId: question.answerKickoffMessageId, agentId: question.agentId, continuationOfRunId: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, status: true } }) : null
  const sent = await prisma.commsMessage.findFirst({ where: { conversationId: question.conversationId,
    kind: 'outbound', authorAgentId: question.agentId, replyToMessageId: question.inboundMessageId,
    deliveryState: 'sent', occurredAt: { gte: question.answeredAt } }, select: { id: true } })
  if (sent) return 'sent'
  if (!run || ['pending', 'running'].includes(run.status)) return 'resuming'
  if (run.status === 'failed') {
    const denied = await prisma.taskEvent.findFirst({ where: { task: { runId: run.id }, eventType: 'run.failed',
      payload: { path: ['message'], equals: 'UOA_AUTHORIZATION_DENIED' } }, select: { id: true } })
    return denied ? 'access_required' : 'stopped'
  }
  if (run.status === 'waiting_approval' || run.status === 'waiting_input') return 'review_required'
  return 'stopped'
}
