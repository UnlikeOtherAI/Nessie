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
  const now = new Date()
  await prisma.commsMessage.updateMany({
    where: { conversationId, kind: 'inbound' },
    data: {
      screeningState: 'done',
      screeningVerdict: 'ordinary',
      screeningProbability: 1,
      screeningCompletedAt: now,
      screening: {
        findings: [],
        rubricVersion: COMMS_SCREENING_RUBRIC_VERSION,
        attempts: 1,
        lastError: null,
        createdAt: now.toISOString(),
      },
    },
  })
}
