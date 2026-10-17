import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * Materialize a product foreign-key anchor only after a caller has verified the
 * stable subject through UOA. This helper grants no membership or access.
 */
export const ensureUoaPrincipalReference = async (
  prisma: Pick<PrismaClient, 'user'> | Prisma.TransactionClient, subject: string,
): Promise<{ id: string; uoaSub: string | null }> => {
  if (!subject || subject !== subject.trim()) throw new Error('UOA_SUBJECT_REQUIRED')
  return prisma.user.upsert({
    // A nonempty same-key update lets Prisma use PostgreSQL ON CONFLICT.
    // An empty update becomes read-then-create and races concurrent references.
    where: { uoaSub: subject }, update: { uoaSub: subject },
    create: { uoaSub: subject, email: null, displayName: null },
    select: { id: true, uoaSub: true },
  })
}
