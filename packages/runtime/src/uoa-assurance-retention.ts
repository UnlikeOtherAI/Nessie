import { Prisma, type PrismaClient } from '@prisma/client'

/** Expired proofs already refuse use. Erase their ciphertext in small, independent batches. */
export const pruneExpiredUoaAssurance = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
): Promise<number> => Number(await prisma.$executeRaw(Prisma.sql`
  DELETE FROM uoa_assurance_credentials
  WHERE id IN (
    SELECT id FROM uoa_assurance_credentials WHERE expires_at <= now()
    ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
`))
