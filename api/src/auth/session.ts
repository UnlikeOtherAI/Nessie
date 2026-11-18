import { randomUUID, type webcrypto } from 'node:crypto'
import { compactVerify, errors, jwtVerify, SignJWT } from 'jose'
import { z } from 'zod'
import {
  AuthProviderResponseTypeSchema,
  TeamInterfaceSchema,
  UoaSessionIdentitySchema,
} from '@nessie/schemas'

type VerificationResult =
  | { ok: true; claims: SessionTokenClaims }
  | { ok: false; code: 'TOKEN_EXPIRED' | 'TOKEN_INVALID'; message: string }

// Keep UTF-8 secret bytes compatible with existing HMAC tokens. Import once per
// configured secret, including concurrent first requests; never fetch a key.
// eslint-disable-next-line no-restricted-syntax -- Bounded derived key material, never session or identity authority.
const signingKeys = new Map<string, Promise<webcrypto.CryptoKey>>()
const getSigningKey = (secret: string): Promise<webcrypto.CryptoKey> => {
  let key = signingKeys.get(secret)
  if (!key) {
    key = crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    if (signingKeys.size >= 4) signingKeys.delete(signingKeys.keys().next().value!)
    signingKeys.set(secret, key)
    void key.catch(() => { if (signingKeys.get(secret) === key) signingKeys.delete(secret) })
  }
  return key
}

const SessionTokenClaimsSchema = z.object({
  exp: z.number().finite(),
  iat: z.number().finite(),
  org: z.string().min(1),
  proj: z.string().min(1),
  providerId: z.string().min(1),
  providerType: AuthProviderResponseTypeSchema,
  roles: z.array(z.string()),
  sid: z.string().min(1),
  sub: z.string().min(1),
  team: z.string().min(1),
  // Server-issued generation for native device registration context changes.
  pv: z.string().optional(),
  // User.tokenVersion revokes access independently of UOA's credential epoch.
  // Historical tokens without tv are checked as generation zero below.
  tv: z.number().int().nonnegative().safe().optional(),
  uoaIdentity: UoaSessionIdentitySchema.optional(),
  // The app the session belongs to, fixed when it is issued and stored with
  // it (`AuthSession.appInterface`); a token from before apps has none and is
  // work (docs/standards/team-hosts.md, "Two apps, one sign-in").
  app: TeamInterfaceSchema.optional(),
})

export type SessionTokenClaims = z.infer<typeof SessionTokenClaimsSchema>
export type SessionTokenInput = Omit<SessionTokenClaims, 'exp' | 'iat' | 'sid'>

const ValidSessionTokenClaimsSchema = SessionTokenClaimsSchema.passthrough()
  .refine((claims) => claims.uoaIdentity === undefined || claims.providerType === 'uoa')

export const issueSessionToken = async (
  input: SessionTokenInput,
  secret: string,
  ttlSeconds: number,
  // A fresh login mints a new session id; a refresh passes the existing one so
  // the access token's `sid` stays stable across a login's rotation chain
  // (keeps session listing/revocation and session-scoped state coherent).
  sessionId?: string,
): Promise<{
  // The claims the token carries, returned so a caller never has to verify a
  // token it has just signed to recover them (2026-09-05 review, FO3-8).
  claims: SessionTokenClaims
  expiresAt: string
  sessionId: string
  token: string
}> => {
  const issuedAt = Math.floor(Date.now() / 1000)
  const claims: SessionTokenClaims = {
    ...input,
    exp: issuedAt + ttlSeconds,
    iat: issuedAt,
    sid: sessionId ?? randomUUID(),
  }

  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .sign(await getSigningKey(secret))

  return {
    claims,
    token,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    sessionId: claims.sid,
  }
}

/**
 * True when this token predates the user's current revocation generation.
 *
 * A user-wide forced sign-out bumps `User.tokenVersion`; every access token
 * minted at an older generation must stop working immediately. Exact-session
 * logout is enforced separately by the live refresh-session `sid` check.
 * Tokens issued before this claim carry no `tv` and read as generation 0.
 */
export const isSessionTokenRevoked = (
  claims: Pick<SessionTokenClaims, 'tv'>,
  currentTokenVersion: number,
): boolean => (claims.tv ?? 0) !== currentTokenVersion

const verifySessionTokenValue = async (
  token: string,
  secret: string,
  allowExpired: boolean,
): Promise<VerificationResult> => {
  const invalid = { ok: false, code: 'TOKEN_INVALID', message: 'Invalid session token' } as const
  if (token.split('.').length !== 3) return invalid
  try {
    const key = await getSigningKey(secret)
    // Logout deliberately ignores the access TTL, but still verifies the exact
    // signed bytes and the same claim shape before identifying a session.
    const verified = allowExpired
      ? await compactVerify(token, key, { algorithms: ['HS256'] })
      : await jwtVerify(token, key, { algorithms: ['HS256'], requiredClaims: ['exp', 'iat'] })
    if (verified.protectedHeader.alg !== 'HS256' || verified.protectedHeader.typ !== 'JWT'
      || verified.protectedHeader.b64 !== undefined || verified.protectedHeader.crit !== undefined) return invalid
    const claims = ValidSessionTokenClaimsSchema.safeParse(allowExpired
      ? JSON.parse(new TextDecoder().decode(verified.payload as Uint8Array)) : verified.payload)
    return claims.success ? { ok: true, claims: claims.data } : invalid
  } catch (error) {
    return error instanceof errors.JWTExpired
      ? { ok: false, code: 'TOKEN_EXPIRED', message: 'Session expired' } : invalid
  }
}

export const verifySessionToken = (
  token: string,
  secret: string,
): Promise<VerificationResult> => verifySessionTokenValue(token, secret, false)

/** Logout authenticates an exact old session even after its access TTL ends. */
export const verifySessionTokenForLogout = (
  token: string,
  secret: string,
): Promise<VerificationResult> => verifySessionTokenValue(token, secret, true)
