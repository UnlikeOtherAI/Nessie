import type { Prisma, PrismaClient } from '@prisma/client'

/** The same receipt identity is checked at preflight and again under an exact-message occurrence lock. */
export const findExistingDelivery = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { dedupeKey?: string; triggerId: string },
): Promise<{ id: string; status: string } | null> =>
  input.dedupeKey
    ? prisma.agentTriggerDelivery.findFirst({
        where: { dedupeKey: input.dedupeKey, triggerId: input.triggerId },
        select: { id: true, status: true },
      })
    : null

export const occurrenceAlreadyHandled = (
  delivery: { id: string; status: string } | null,
  retry: { reuseDeliveryId?: string } | undefined,
): boolean => {
  if (!delivery) return false
  return !(retry?.reuseDeliveryId === delivery.id && delivery.status === 'failed')
}
