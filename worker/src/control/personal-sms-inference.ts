import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { SmsDomainError } from '@nessie/team-admin'

/** Stable operation namespace distinct from the inbound financial receipt's UUID. */
export const personalSmsInferenceKey = (receiptId: string): string => {
  const hash = createHash('sha256').update(`personal-sms-inference:${receiptId}`).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** One use across workers and responder changes. Unknown model completion is never another paid turn. */
export const claimPersonalSmsInference = async (prisma: PrismaClient, input: {
  receiptId: string; organizationId: string; numberId: string; actorUserId: string;
  allocationId: string; agentId: string; threadId: string
}): Promise<string> => {
  const key = personalSmsInferenceKey(input.receiptId)
  const claim = await prisma.smsOperation.createMany({ data: [{ organizationId: input.organizationId,
    numberId: input.numberId, actorUserId: input.actorUserId, key, kind: 'personal_inference', state: 'claimed',
    input: { receiptId: input.receiptId, allocationId: input.allocationId,
      agentId: input.agentId, threadId: input.threadId },
  }], skipDuplicates: true })
  if (claim.count !== 1) throw new SmsDomainError('PERSONAL_SMS_INFERENCE_UNCERTAIN')
  return key
}
