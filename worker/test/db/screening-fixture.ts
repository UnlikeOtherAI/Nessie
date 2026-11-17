import type { PrismaClient } from '@prisma/client'
import { COMMS_SCREENING_RUBRIC_VERSION } from '@nessie/schemas'

/**
 * What a finished screening job leaves for an ordinary customer message
 * (docs/standards/clients-records.md → "Screening"): every inbound message of
 * the conversation screened `ordinary` with full confidence. An automatic
 * reply needs it for every message it answers, so a suite that sends one
 * without running the job records it first.
 */
export const markScreenedOrdinary = async (prisma: PrismaClient, conversationId: string): Promise<void> => {
  const messages = await prisma.commsMessage.findMany({ where: { conversationId, kind: 'inbound' },
    select: { id: true, conversation: { select: { organizationId: true } } } })
  for (const message of messages) {
    await prisma.commsMessageScreening.upsert({
      where: { messageId: message.id },
      create: { messageId: message.id, organizationId: message.conversation.organizationId, conversationId,
        state: 'done', verdict: 'ordinary', probability: 1, rubricVersion: COMMS_SCREENING_RUBRIC_VERSION,
        completedAt: new Date() },
      update: { state: 'done', verdict: 'ordinary', probability: 1, completedAt: new Date() },
    })
  }
}
