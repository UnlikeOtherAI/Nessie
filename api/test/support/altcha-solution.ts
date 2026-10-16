import { solveChallenge, type Challenge } from 'altcha-lib'
import { deriveKey as pbkdf2 } from 'altcha-lib/algorithms/pbkdf2'
import { deriveKey as sha } from 'altcha-lib/algorithms/sha'

/**
 * The `altcha` field an ALTCHA client posts for a challenge, solved by
 * altcha-lib itself: the challenge and its solution as JSON in base64
 * (docs/standards/newsletter.md → "Signup forms"). For route tests that post
 * as the embed script does, and for checking what the script posted.
 */
export const solveAltchaChallenge = async (challenge: Challenge): Promise<string> => {
  const deriveKey = challenge.parameters.algorithm.startsWith('PBKDF2/') ? pbkdf2 : sha
  const solution = await solveChallenge({ challenge, deriveKey })
  if (!solution) throw new Error('The challenge was not solved in time.')
  const payload = { challenge: { parameters: challenge.parameters, signature: challenge.signature }, solution }
  return Buffer.from(JSON.stringify(payload)).toString('base64')
}

export type AltchaPayload = { challenge: Challenge; solution: { counter: number; derivedKey: string } }

/** What a posted `altcha` field holds. */
export const readAltchaPayload = (altcha: string): AltchaPayload =>
  JSON.parse(Buffer.from(altcha, 'base64').toString('utf8'))
