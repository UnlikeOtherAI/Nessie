import type { PrismaClient, Prisma } from '@prisma/client'

import { SmsDomainError } from './sms-domain.js'

/** A Nessie-owned line may route to an agent now or after reassignment. Never dial it from another agent. */
export const assertExternalPhoneDestination = async (
  prisma: PrismaClient | Prisma.TransactionClient, destination: string,
): Promise<void> => {
  const managed = await prisma.smsNumber.findFirst({
    where: { number: destination, status: { notIn: ['released', 'unacquired'] } },
    select: { id: true },
  })
  if (managed) throw new SmsDomainError('VOICE_AGENT_DESTINATION_BLOCKED', 409)
}
