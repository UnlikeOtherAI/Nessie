import type { PrismaClient } from '@prisma/client'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { requestHash, type SourceAuthorizationRequest } from '@remember-ninja/learning'

export class RememberSourceProofError extends Error {
  constructor(readonly status: 403 | 503) { super('remember_source_authority_unavailable') }
}
export type RememberSourceProofOptions = {
  issuer?: string
  audience?: string
  key?: JWTVerifyGetKey
  now?: () => number
}

const fixedOrigin = (value: string): string => {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.origin !== value) throw new RememberSourceProofError(503)
  return value
}

/** Configured service origins only; token headers never select a key URL. */
export const createRememberSourceProofVerifier = (
  prisma: Pick<PrismaClient, 'learningAuthorityRequest'>,
  options: RememberSourceProofOptions = {},
) => {
  const issuer = fixedOrigin(options.issuer ?? process.env.REMEMBER_UOA_AUDIENCE ?? 'https://api.remember.ninja')
  const audience = fixedOrigin(options.audience ?? process.env.REMEMBER_NESSIE_ISSUER ?? 'https://api.nessie.works')
  const key = options.key ?? createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer), {
    timeoutDuration: 5000, cooldownDuration: 5000,
  })
  return async (token: unknown, input: SourceAuthorizationRequest): Promise<number> => {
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
    try {
      // The unique key is the cross-process arbiter: one concurrent request wins.
      await prisma.learningAuthorityRequest.create({ data: {
        jti: payload.jti, expiresAt: new Date(payload.exp! * 1000),
      } })
    } catch (error) {
      throw new RememberSourceProofError((error as { code?: string }).code === 'P2002' ? 403 : 503)
    }
    return payload.exp!
  }
}
