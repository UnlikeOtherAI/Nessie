import type { Prisma, PrismaClient } from '@prisma/client'

import { runWithProductTransitionLock } from './product-transition-lock.js'

export const runWithDeepWaterTransitionLock = <T>(
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string },
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => runWithProductTransitionLock(
  prisma,
  { organizationId: input.organizationId, teamId: input.teamId, productSlug: 'deep-water' },
  action,
)
