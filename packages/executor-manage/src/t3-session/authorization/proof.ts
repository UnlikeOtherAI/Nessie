import { createHash } from 'node:crypto'
import { calculateJwkThumbprint, decodeProtectedHeader, importJWK, jwtVerify } from 'jose'
import { T3EnvironmentError } from './errors.js'

export const t3CredentialHash = (value: string): string => createHash('sha256').update(value).digest('hex')
const proofSeal = Symbol('nessie.t3.verified-dpop')
export type T3VerifiedProof = Readonly<{ thumbprint: string; jtiHash: string; expiresAt: Date;
  [proofSeal]: true }>

/** Pinned T3 uses ES256/P-256. No remote key lookup, algorithm negotiation or private JWK is accepted. */
export const verifyT3Dpop = async (input: {
  proof: string; method: string; publicUrl: string; accessToken?: string; expectedThumbprint?: string | null
}, now = new Date()): Promise<T3VerifiedProof> => {
  try {
    if (input.proof.length > 16_384) throw Error('size')
    const header = decodeProtectedHeader(input.proof)
    const jwk = header.jwk
    if (header.typ !== 'dpop+jwt' || header.alg !== 'ES256' || !jwk || jwk.kty !== 'EC'
      || jwk.crv !== 'P-256' || jwk.d !== undefined || header.jku || header.x5u
      || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') throw Error('key')
    const { payload } = await jwtVerify(input.proof, await importJWK(jwk, 'ES256'), {
      algorithms: ['ES256'], typ: 'dpop+jwt', currentDate: now, requiredClaims: ['jti', 'htm', 'htu', 'iat'],
    })
    const target = new URL(input.publicUrl)
    target.search = ''; target.hash = ''
    if (payload.htm !== input.method || payload.htu !== target.href
      || !Number.isSafeInteger(payload.iat) || Math.abs(now.getTime() / 1000 - payload.iat!) > 60
      || typeof payload.jti !== 'string' || payload.jti.length < 1 || payload.jti.length > 200) throw Error('claims')
    if (input.accessToken !== undefined && payload.ath !== createHash('sha256')
      .update(input.accessToken).digest('base64url')) throw Error('ath')
    const thumbprint = await calculateJwkThumbprint(jwk, 'sha256')
    if (input.expectedThumbprint && thumbprint !== input.expectedThumbprint) throw Error('thumbprint')
    return Object.freeze({ thumbprint, jtiHash: t3CredentialHash(payload.jti),
      expiresAt: new Date((payload.iat! + 61) * 1000), [proofSeal]: true as const })
  } catch {
    // JWT/key/claim parser errors may contain input. They never cross this boundary.
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
}

export const requireVerifiedT3Proof = (proof: T3VerifiedProof, now: Date): void => {
  if (proof[proofSeal] !== true || proof.expiresAt <= now) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  }
}
