import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { requestHash, type SourceAuthorizationRequest } from '@remember-ninja/learning'
import { createAuthControlAdmitter, type AdmittedAuthControl } from '@nessie/db'
import { withOriginalLearningCallback, type OriginalLearningCallbackFacts,
  type TeamAdmissionDependencies } from '@nessie/runtime'

export class RememberSourceProofError extends Error {
  constructor(readonly status: 403 | 503) { super('remember_source_authority_unavailable') }
}
export type RememberSourceProofOptions = {
  issuer?: string
  audience?: string
  key?: JWTVerifyGetKey
  now?: () => number
}
declare const verifiedProof: unique symbol
export type VerifiedRememberSourceProof = { readonly [verifiedProof]: true }
// Original source, budget and replay authority live in PostgreSQL on every replica.
// eslint-disable-next-line no-restricted-syntax -- Transient signature brands, never a durable authority cache.
const proofs = new WeakMap<object, OriginalLearningCallbackFacts>()

/** Only the signature verifier populates this private map. Copies and body objects are refused. */
export const withVerifiedRememberSourceProof = async <T>(
  proof: VerifiedRememberSourceProof, input: SourceAuthorizationRequest, body: () => Promise<T>,
  dependencies: Omit<TeamAdmissionDependencies<OriginalLearningCallbackFacts>,
    'resolveAuthority' | 'confirmLiveAuthority'> = {},
): Promise<T> => {
  const facts = proofs.get(proof)
  if (!facts || facts.expiresAt <= Date.now() || facts.requestHash !== input.requestHash
    || facts.bindingHash !== requestHash(input.binding)) throw new RememberSourceProofError(403)
  const issuer = createAuthControlAdmitter({ verify: async () => ({
    kind: 'remember_source_request', authorityRef: facts.grantId, authorityFence: facts.jti,
    issuerId: 'nessie.remember.source-request.v1', evidenceDigest: facts.requestHash, expiresAt: facts.expiresAt,
  }) })
  const cap: AdmittedAuthControl = await issuer.admit(proof)
  return withOriginalLearningCallback(cap, facts, body, dependencies)
}

const fixedOrigin = (value: string): string => {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.origin !== value) throw new RememberSourceProofError(503)
  return value
}

/** Configured service origins only; token headers never select a key URL. */
export const createRememberSourceProofVerifier = (
  options: RememberSourceProofOptions = {},
) => {
  const issuer = fixedOrigin(options.issuer ?? process.env.REMEMBER_UOA_AUDIENCE ?? 'https://api.remember.ninja')
  const audience = fixedOrigin(options.audience ?? process.env.REMEMBER_NESSIE_ISSUER ?? 'https://api.nessie.works')
  const key = options.key ?? createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer), {
    timeoutDuration: 5000, cooldownDuration: 5000,
  })
  return async (token: unknown, input: SourceAuthorizationRequest): Promise<VerifiedRememberSourceProof> => {
    if (typeof token !== 'string' || !token || token.length > 16_384) throw new RememberSourceProofError(403)
    const { requestHash: hash, ...body } = input
    if (requestHash(body) !== hash) throw new RememberSourceProofError(403)
    const now = Math.floor((options.now ?? Date.now)() / 1000)
    let verified
    try {
      verified = await jwtVerify(token, key, {
        issuer, audience, algorithms: ['RS256'], typ: 'JWT',
        currentDate: new Date(now * 1000), requiredClaims: ['iat', 'exp', 'jti', 'sub'],
      })
    } catch (error) {
      const code = (error as { code?: string }).code
      const denied = code && ['ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID',
        'ERR_JWS_INVALID', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED',
        'ERR_JOSE_NOT_SUPPORTED', 'ERR_JWKS_NO_MATCHING_KEY'].includes(code)
      throw new RememberSourceProofError(denied ? 403 : 503)
    }
    const { payload, protectedHeader } = verified
    if (typeof protectedHeader.kid !== 'string' || !protectedHeader.kid
      || payload.aud !== audience || payload.sub !== input.binding.subject || payload.requestHash !== hash
      || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp)
      || payload.iat! > now || payload.exp! <= now || payload.exp! <= payload.iat!
      || payload.exp! - payload.iat! > 30 || now - payload.iat! > 30
      || typeof payload.jti !== 'string' || !payload.jti || payload.jti.length > 200) {
      throw new RememberSourceProofError(403)
    }
    const proof = Object.freeze({}) as VerifiedRememberSourceProof
    proofs.set(proof, Object.freeze({ grantId: input.binding.grantId, bindingHash: requestHash(input.binding),
      subject: payload.sub, requestHash: hash, jti: payload.jti, expiresAt: payload.exp! * 1000 }))
    return proof
  }
}
