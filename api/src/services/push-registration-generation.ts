import type { PrismaClient } from '@prisma/client'

/**
 * Allocate the next server-owned ordering value for a physical-device handoff.
 *
 * This is global by design: a former account's stale session must sort before
 * the next account's registration for the same installation.
 */
export const nextPushRegistrationGeneration = async (
  prisma: Pick<PrismaClient, 'systemCounter'>,
): Promise<bigint> => {
  const generation = await prisma.systemCounter.upsert({
    where: { name: 'push_registration' },
    create: { name: 'push_registration', value: 1n },
    update: { value: { increment: 1n } },
    select: { value: true },
  })
  return generation.value
}
