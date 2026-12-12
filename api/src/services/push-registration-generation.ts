import type { PrismaClient } from '@prisma/client'
import { SYSTEM_CURSOR_GLOBAL_KEY, SYSTEM_CURSOR_NAMESPACE } from '@nessie/db'

/**
 * Allocate the next server-owned ordering value for a physical-device handoff.
 *
 * This is global by design: a former account's stale session must sort before
 * the next account's registration for the same installation.
 */
export const nextPushRegistrationGeneration = async (
  prisma: Pick<PrismaClient, 'systemCursor'>,
): Promise<bigint> => {
  const generation = await prisma.systemCursor.upsert({
    where: {
      namespace_scopeKey: {
        namespace: SYSTEM_CURSOR_NAMESPACE.PUSH_REGISTRATION_GENERATION,
        scopeKey: SYSTEM_CURSOR_GLOBAL_KEY,
      },
    },
    create: {
      namespace: SYSTEM_CURSOR_NAMESPACE.PUSH_REGISTRATION_GENERATION,
      scopeKey: SYSTEM_CURSOR_GLOBAL_KEY,
      valueBigInt: 1n,
    },
    update: { valueBigInt: { increment: 1n } },
    select: { valueBigInt: true },
  })
  return generation.valueBigInt ?? 1n
}
