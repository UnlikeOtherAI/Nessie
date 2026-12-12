import type { PrismaClient } from '@prisma/client'

/**
 * Allocate the next server-owned ordering value for a physical-device handoff.
 *
 * This is global by design: a former account's stale session must sort before
 * the next account's registration for the same installation.
 */
export const nextPushRegistrationGeneration = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
): Promise<bigint> => {
  // Gaps after a rollback are harmless. Only the relative order matters.
  const [generation] = await prisma.$queryRaw<Array<{ value: bigint }>>`
    SELECT nextval('push_registration_generation') AS value
  `
  if (!generation) throw new Error('Missing push registration generation')
  return generation.value
}
