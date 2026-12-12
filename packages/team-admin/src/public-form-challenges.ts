import { Prisma, type PrismaClient } from '@prisma/client'
import { NewsletterChallengeProviderSchema, type NewsletterChallengeProvider } from '@nessie/schemas'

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
    INSERT INTO ephemeral_auth_tokens (id, kind, lookup_key, expires_at, consumed_at, created_at)
    VALUES (gen_random_uuid(), 'public_form_challenge', ${input.signature}, ${input.expiresAt.toISOString()}::timestamptz, NOW(), NOW())
    ON CONFLICT (kind, lookup_key) DO NOTHING
  `)
  return spent === 1
}

/** The team's managed challenge as a form asks for it: the provider, the secret's reference and the site key. */
export type PublicFormManagedChallenge = { provider: NewsletterChallengeProvider; secretRef: string; siteKey: string }

/**
 * The managed challenge a public form asks, under the team's own site key:
 * only while the form says so and the team holds a provider's key and secret
 * (Newsletter › Settings, which every public form of the team shares).
 */
export const publicFormManagedChallenge = (
  asked: boolean,
  settings: {
    challengeProvider: string | null
    challengeSecretRef: string | null
    challengeSiteKey: string | null
  } | null,
): PublicFormManagedChallenge | null => {
  const provider = NewsletterChallengeProviderSchema.safeParse(settings?.challengeProvider)
  return asked && provider.success && settings?.challengeSiteKey && settings.challengeSecretRef
    ? { provider: provider.data, secretRef: settings.challengeSecretRef, siteKey: settings.challengeSiteKey }
    : null
}

/**
 * A filled honeypot (`b_<id>`, as `newsletterSignupHoneypotName` and
 * `contactFormHoneypotName` name it): no person sees the field, so whatever
 * filled it is not a person.
 */
export const publicFormHoneypotFilled = (value: unknown): boolean =>
  Array.isArray(value) ? value.some((entry) => publicFormHoneypotFilled(entry))
    : typeof value === 'string' && value.trim() !== ''

/** Forgets the challenges that have expired: the signup sweep calls this beside its own work. */
export const sweepPublicFormChallenges = async (db: Db, now: Date = new Date()): Promise<number> =>
  (await db.ephemeralAuthToken.deleteMany({
    where: { kind: 'public_form_challenge', expiresAt: { lt: now } },
  })).count
