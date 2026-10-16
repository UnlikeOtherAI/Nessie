import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * The proof-of-work challenges public forms have spent
 * (docs/standards/newsletter-signup-forms.md → "Keeping the forms clean"). A challenge is
 * spent by its own signature, once: a second submit carrying it is a replay.
 * A row outlives its challenge by nothing — once the challenge has expired it
 * is refused for that anyway, and the sweep forgets it.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** Spends a challenge; false when it was spent before. */
export const spendPublicFormChallenge = async (
  db: Db,
  input: { expiresAt: Date; signature: string },
): Promise<boolean> => {
  const spent = await db.$executeRaw(Prisma.sql`
    INSERT INTO public_form_challenges (signature, expires_at)
    VALUES (${input.signature}, ${input.expiresAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    ON CONFLICT (signature) DO NOTHING
  `)
  return spent === 1
}

/** Forgets the challenges that have expired: the signup sweep calls this beside its own work. */
export const sweepPublicFormChallenges = async (db: Db, now: Date = new Date()): Promise<number> =>
  (await db.publicFormChallenge.deleteMany({ where: { expiresAt: { lt: now } } })).count
