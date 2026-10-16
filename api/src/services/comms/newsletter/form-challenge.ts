import { createHmac } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { createChallenge, randomInt, verifySolution, type Challenge, type Solution } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import { spendPublicFormChallenge } from '@nessie/team-admin'

/**
 * The proof of work every public form asks of a script before it posts
 * (docs/standards/newsletter-signup-forms.md → "Keeping the forms clean"), ALTCHA's own
 * format so any ALTCHA client solves it. It proves work, not a person, so
 * passing it never lifts a limit. A challenge is signed for one form, lives
 * ten minutes, is spent once, and a solution handed in sooner than a person
 * fills a form is refused.
 */

const ALGORITHM = 'PBKDF2/SHA-256'
const COST = 5_000
const LIFETIME_MS = 10 * 60_000
/** Nobody reads a form, types an address and presses the button in under three seconds. */
export const PUBLIC_FORM_FILL_FLOOR_MS = 3_000
/** Under five seconds is possible, and worth a second look. */
export const PUBLIC_FORM_FAST_MS = 5_000

/** Two keys from the API's own secret, one for the challenge and one for its derived key, each for this alone. */
const keys = (authSecret: string) => ({
  hmacKeySignatureSecret: createHmac('sha256', authSecret).update('nessie.public-form.challenge-key.v1').digest('hex'),
  hmacSignatureSecret: createHmac('sha256', authSecret).update('nessie.public-form.challenge.v1').digest('hex'),
})

/**
 * A challenge for one form, with the moment it was issued signed into it.
 * `work` is for tests, which make a quick one; the signature covers it, so no
 * client can make a challenge easier than it was issued.
 */
export const issuePublicFormChallenge = (
  authSecret: string,
  formId: string,
  now: number = Date.now(),
  work: { cost: number; counter: number } = { cost: COST, counter: randomInt(10_000, 5_000) },
): Promise<Challenge> =>
  createChallenge({
    algorithm: ALGORITHM,
    cost: work.cost,
    counter: work.counter,
    data: { form: formId, issuedAt: now },
    deriveKey,
    expiresAt: new Date(now + LIFETIME_MS),
    ...keys(authSecret),
  })

export type PublicFormChallengeOutcome = { elapsedMs: number; spent: true } | { spent: false }

/** The `altcha` field: the challenge and its solution, as JSON in base64, as ALTCHA's clients post it. */
const readPayload = (altcha: string): { challenge: Challenge; solution: Solution } | null => {
  try {
    const value: unknown = JSON.parse(Buffer.from(altcha, 'base64').toString('utf8'))
    const { challenge, solution } = (value ?? {}) as { challenge?: unknown; solution?: unknown }
    return challenge && typeof challenge === 'object' && solution && typeof solution === 'object'
      ? { challenge: challenge as Challenge, solution: solution as Solution }
      : null
  } catch {
    return null
  }
}

/**
 * Checks a submit's solution and spends its challenge: forged, solved wrong,
 * expired, for another form, spent before, or handed in under the fill floor
 * are all one refusal.
 */
export const spendPublicFormSolution = async (
  prisma: PrismaClient,
  input: { altcha: string; authSecret: string; formId: string; now?: number },
): Promise<PublicFormChallengeOutcome> => {
  const now = input.now ?? Date.now()
  const payload = readPayload(input.altcha)
  if (!payload) return { spent: false }
  let verified = false
  try {
    verified = (await verifySolution({ ...payload, deriveKey, ...keys(input.authSecret) })).verified
  } catch {
    return { spent: false }
  }
  const data = (payload.challenge.parameters?.data ?? {}) as { form?: unknown; issuedAt?: unknown }
  const signature = payload.challenge.signature
  const expiresAt = payload.challenge.parameters?.expiresAt
  if (!verified || data.form !== input.formId || typeof data.issuedAt !== 'number' || !signature
    || typeof expiresAt !== 'number') return { spent: false }
  // Spent before the fill floor is checked: a solution too quick is not one to hand in again later.
  if (!await spendPublicFormChallenge(prisma, { expiresAt: new Date(expiresAt * 1000), signature })) {
    return { spent: false }
  }
  const elapsedMs = now - data.issuedAt
  return elapsedMs < PUBLIC_FORM_FILL_FLOOR_MS ? { spent: false } : { elapsedMs, spent: true }
}
