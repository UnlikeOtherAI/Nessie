import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  AuthProviderResponseTypeSchema,
  UoaSessionIdentitySchema,
  type AuthProviderResponseType,
  type UoaSessionIdentity,
} from '@nessie/schemas'

type VerificationResult =
  | { ok: true; claims: SessionTokenClaims }
  | { ok: false; code: 'TOKEN_EXPIRED' | 'TOKEN_INVALID'; message: string }

export type SessionTokenClaims = {
  exp: number
  iat: number
  org: string
  proj: string
  providerId: string
  providerType: AuthProviderResponseType
  roles: string[]
  sid: string
  sub: string
  team: string
  // Server-issued generation for native device registration context changes.
  pv?: string
  // User.tokenVersion revokes access independently of UOA's credential epoch.
  // Historical tokens without tv are checked as generation zero below.
  tv?: number
  uoaIdentity?: UoaSessionIdentity
}
export type SessionTokenInput = Omit<SessionTokenClaims, 'exp' | 'iat' | 'sid'>

const HS256_HEADER_B64 = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
const VALID_PROVIDER_TYPES = new Set<string>(AuthProviderResponseTypeSchema.options)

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

  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')
  const signingInput = `${HS256_HEADER_B64}.${payloadB64}`
  const sigB64 = createHmac('sha256', Buffer.from(secret, 'utf8')).update(signingInput).digest('base64url')
  const token = `${signingInput}.${sigB64}`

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

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

const parseClaimsFast = (raw: unknown): SessionTokenClaims | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.exp !== 'number' || !Number.isFinite(obj.exp)
    || typeof obj.iat !== 'number' || !Number.isFinite(obj.iat)
    || !isNonEmptyString(obj.org)
    || !isNonEmptyString(obj.proj)
    || !isNonEmptyString(obj.providerId)
    || typeof obj.providerType !== 'string' || !VALID_PROVIDER_TYPES.has(obj.providerType)
    || !Array.isArray(obj.roles)
    || !isNonEmptyString(obj.sid)
    || !isNonEmptyString(obj.sub)
    || !isNonEmptyString(obj.team)
  ) {
    return null
  }
  for (let i = 0; i < obj.roles.length; i += 1) {
    if (typeof obj.roles[i] !== 'string') return null
  }
  if (obj.pv !== undefined && typeof obj.pv !== 'string') return null
  if (
    obj.tv !== undefined
    && (typeof obj.tv !== 'number' || !Number.isSafeInteger(obj.tv) || obj.tv < 0)
  ) {
    return null
  }
  let uoaIdentity: SessionTokenClaims['uoaIdentity']
  if (obj.uoaIdentity !== undefined) {
    if (obj.providerType !== 'uoa') return null
    const parsedIdentity = UoaSessionIdentitySchema.safeParse(obj.uoaIdentity)
    if (!parsedIdentity.success) return null
    uoaIdentity = parsedIdentity.data
  }
  return {
    exp: obj.exp,
    iat: obj.iat,
    org: obj.org,
    proj: obj.proj,
    providerId: obj.providerId,
    providerType: obj.providerType as AuthProviderResponseType,
    roles: obj.roles as string[],
    sid: obj.sid,
    sub: obj.sub,
    team: obj.team,
    ...(obj.pv !== undefined ? { pv: obj.pv as string } : {}),
    ...(obj.tv !== undefined ? { tv: obj.tv as number } : {}),
    ...(uoaIdentity !== undefined ? { uoaIdentity } : {}),
  }
}

const verifySessionTokenSync = (
  token: string,
  secret: string,
  allowExpired: boolean,
): VerificationResult => {
  const invalid = { ok: false, code: 'TOKEN_INVALID', message: 'Invalid session token' } as const
  const firstDot = token.indexOf('.')
  if (firstDot <= 0) return invalid
  const secondDot = token.indexOf('.', firstDot + 1)
  if (secondDot <= firstDot + 1 || secondDot >= token.length - 1) return invalid
  if (token.indexOf('.', secondDot + 1) !== -1) return invalid

  const headerB64 = token.slice(0, firstDot)
  const payloadB64 = token.slice(firstDot + 1, secondDot)
  const sigB64 = token.slice(secondDot + 1)
  if (!BASE64URL_RE.test(headerB64) || !BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) {
    return invalid
  }

  let sigBuf: Buffer
  try {
    sigBuf = Buffer.from(sigB64, 'base64url')
  } catch {
    return invalid
  }
  const expectedSig = createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(token.slice(0, secondDot))
    .digest()
  if (sigBuf.length !== expectedSig.length || !timingSafeEqual(sigBuf, expectedSig)) {
    return invalid
  }

  let header: unknown
  let payload: unknown
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'))
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
  } catch {
    return invalid
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) return invalid
  const h = header as Record<string, unknown>
  if (
    h.alg !== 'HS256'
    || (h.typ !== undefined && h.typ !== 'JWT')
    || h.b64 !== undefined
    || h.crit !== undefined
  ) {
    return invalid
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return invalid
  const p = payload as Record<string, unknown>
  if (!allowExpired) {
    const now = Math.floor(Date.now() / 1000)
    if (typeof p.exp !== 'number' || !Number.isFinite(p.exp)) return invalid
    if (typeof p.iat !== 'number' || !Number.isFinite(p.iat)) return invalid
    if (p.nbf !== undefined && (typeof p.nbf !== 'number' || !Number.isFinite(p.nbf) || p.nbf > now)) {
      return invalid
    }
    if (p.exp <= now) {
      return { ok: false, code: 'TOKEN_EXPIRED', message: 'Session expired' }
    }
  }

  const claims = parseClaimsFast(p)
  return claims ? { ok: true, claims } : invalid
}

export const verifySessionToken = async (
  token: string,
  secret: string,
): Promise<VerificationResult> => verifySessionTokenSync(token, secret, false)

/** Logout authenticates an exact old session even after its access TTL ends. */
export const verifySessionTokenForLogout = async (
  token: string,
  secret: string,
): Promise<VerificationResult> => verifySessionTokenSync(token, secret, true)
