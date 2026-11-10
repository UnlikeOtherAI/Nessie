import { randomUUID } from 'node:crypto'
import {
  LearningTokenError,
  LearningTokenTypes,
  signLearningToken,
  verifyLearningToken,
} from '@remember-ninja/learning'

import type { RememberConnection } from './connection.js'

/**
 * The wire side of the memory service's source check: the proof it sends on
 * `POST /api/internal/remember/source-authorize` and the decision Nessie
 * answers with, both signed with the secret the two services share. What the
 * decision says is the API's to decide (`decideMemorySources`); this only
 * proves who is asking and who answered.
 */

/** The proof did not verify; `reason` says which check refused it, never the token. */
export class RememberSourceProofError extends Error {
  constructor(readonly reason: string) {
    super(`Memory service source proof refused: ${reason}`)
    this.name = 'RememberSourceProofError'
  }
}

/**
 * Verifies the `X-Remember-Source-Request` proof: signed with the shared
 * secret, issued by the memory service for this Nessie, and no longer-lived
 * than `maxLifetimeSeconds`. Returns the request hash and subject it vouches
 * for, which the caller compares with the request it arrived on.
 */
export const verifyRememberSourceProof = (
  connection: RememberConnection,
  token: unknown,
  options: { maxLifetimeSeconds: number; now?: () => number },
): { requestHash: unknown; subject: string } => {
  try {
    const claims = verifyLearningToken(connection.key, token, {
      audience: connection.nessieIssuer,
      issuer: connection.origin,
      maxLength: 16_384,
      maxLifetimeSeconds: options.maxLifetimeSeconds,
      type: LearningTokenTypes.sourceRequest,
      ...(options.now ? { now: options.now } : {}),
    })
    return { requestHash: claims.requestHash, subject: claims.sub }
  } catch (error) {
    if (error instanceof LearningTokenError) throw new RememberSourceProofError(error.reason)
    throw error
  }
}

/** Signs Nessie's answer to one source check, for the memory service to verify. */
export const signRememberSourceDecision = (
  connection: RememberConnection,
  input: { decision: unknown; expiresAt: number; issuedAt: number; subject: string },
): string => signLearningToken(connection.key, LearningTokenTypes.sourceDecision, {
  aud: connection.origin,
  decision: input.decision,
  exp: input.expiresAt,
  iat: input.issuedAt,
  iss: connection.nessieIssuer,
  jti: randomUUID(),
  sub: input.subject,
})
