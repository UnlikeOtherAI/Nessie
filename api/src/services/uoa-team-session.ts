import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { resolveExternalTeamSelection } from './identity-display.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import { lockRefreshFamily, refreshTokenSelect, type RefreshTokenRecord } from './refresh-token-family.js'
import { prepareUoaRefresh } from './refresh-token-uoa.js'
import { clientHash, loadUoaSettings } from './uoa-auth.js'
import {
  ensureStoredConfigUrl,
  parseUoaSessionExchange,
  type UoaSessionExchange,
} from './uoa-session.js'
import { requestUoaRefreshTokens } from './uoa-session-refresh-request.js'
import { fetchUoaTeamDirectory, type UoaSessionHttpDeps } from './uoa-team-directory.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

export const UOA_TEAM_SESSION_GRANT = 'urn:unlikeotherai:params:oauth:grant-type:team-session'

export type UoaTeamSessionFailure =
  /** The original sign-in cannot open this team: sign in for it in the browser. */
  | 'INTERACTION_REQUIRED'
  | 'TEAM_NOT_AVAILABLE'
  /** The sign-in itself has ended: sign in again. */
  | 'TEAM_SWITCH_REAUTH_REQUIRED'
  /** Another tab renewed this session first; refresh and try again. */
  | 'TEAM_SWITCH_CONFLICT'
  /** The target is the session's own UOA team: the ordinary switch rotates back to it without UOA. */
  | 'TEAM_SESSION_OWN_TEAM'
  | 'TEAM_SWITCH_UNAVAILABLE'

export class UoaTeamSessionError extends Error {
  constructor(readonly code: UoaTeamSessionFailure) {
    super(`UnlikeOtherAI team session: ${code}`)
    this.name = 'UoaTeamSessionError'
  }
  get status(): number {
    return this.code === 'TEAM_SWITCH_REAUTH_REQUIRED' ? 401
      : this.code === 'TEAM_SWITCH_CONFLICT' || this.code === 'TEAM_SESSION_OWN_TEAM' ? 409
        : this.code === 'TEAM_SWITCH_UNAVAILABLE' ? 503 : 403
  }
}

type Source = Awaited<ReturnType<typeof prepareUoaRefresh>>

/**
 * The presented session's own upstream refresh token, read under its family
 * lock. Nothing is rotated or written: the session the person stands in stays
 * exactly as it was.
 */
const readSource = (
  prisma: PrismaClient,
  input: { rawRefreshToken: string; userId: string; sessionId: string; encryption: EncryptionKeyRingInput },
): Promise<Source> => prisma.$transaction(async (tx) => {
  const tokenHash = hashRefreshToken(input.rawRefreshToken)
  const hint = await tx.refreshToken.findUnique({ where: { tokenHash }, select: { familyId: true } })
  if (!hint) throw new UoaTeamSessionError('TEAM_SWITCH_REAUTH_REQUIRED')
  await lockRefreshFamily(tx, hint.familyId)
  const presented = await tx.refreshToken.findUnique({ where: { tokenHash },
    select: refreshTokenSelect }) as RefreshTokenRecord | null
  const now = new Date()
  if (!presented || presented.frameSession || presented.revokedAt || presented.expiresAt <= now
    || presented.userId !== input.userId || presented.sessionId !== input.sessionId
    || presented.providerType !== 'uoa') {
    throw new UoaTeamSessionError('TEAM_SWITCH_REAUTH_REQUIRED')
  }
  if (presented.replacedById) throw new UoaTeamSessionError('TEAM_SWITCH_CONFLICT')
  try {
    return await prepareUoaRefresh(tx, { encryption: input.encryption, now, presented })
  } catch {
    throw new UoaTeamSessionError('TEAM_SWITCH_REAUTH_REQUIRED')
  }
}, AUTH_LOCK_TRANSACTION_OPTIONS)

const upstreamCode = async (response: Response): Promise<string | undefined> => {
  try {
    const body = await response.json() as { code?: unknown; error?: unknown }
    const code = typeof body.code === 'string' ? body.code : body.error
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

const failureFor = (status: number, code: string | undefined): UoaTeamSessionFailure => {
  if (status === 403 && code === 'INTERACTION_REQUIRED') return 'INTERACTION_REQUIRED'
  if (status === 403 && code === 'TEAM_NOT_AVAILABLE') return 'TEAM_NOT_AVAILABLE'
  if (status === 401 && code === 'INVALID_REFRESH_TOKEN') return 'TEAM_SWITCH_REAUTH_REQUIRED'
  // A UOA that does not take this request (an older UOA without the grant) leaves the browser
  // sign-in as the way in, exactly as before the grant existed.
  if (status === 400) return 'INTERACTION_REQUIRED'
  // Anything else proves nothing about the person's sign-in: never send them to the browser for it.
  return 'TEAM_SWITCH_UNAVAILABLE'
}

/**
 * Ask UOA for a separate session in another of the person's teams, issued from
 * the sign-in the presented session already holds (the team-session grant). The
 * answer is the same `UoaSessionExchange` a code exchange produces, so the
 * caller finishes it exactly as it finishes a team re-sign-in.
 */
export const exchangeUoaTeamSession = async (
  prisma: PrismaClient,
  input: {
    rawRefreshToken: string
    userId: string
    sessionId: string
    target: { organizationId: string; teamId: string }
    encryption: EncryptionKeyRingInput
  },
  deps: UoaSessionHttpDeps = {},
): Promise<UoaSessionExchange> => {
  const settings = loadUoaSettings()
  if (!settings.clientSecret) throw new UoaTeamSessionError('TEAM_SWITCH_UNAVAILABLE')
  const source = await readSource(prisma, input)
  const configUrl = ensureStoredConfigUrl(settings, source.credential.configUrl)
  const tokenUrl = new URL(`${settings.baseUrl}/auth/token`)
  tokenUrl.searchParams.set('config_url', configUrl)
  let result: Awaited<ReturnType<typeof requestUoaRefreshTokens>>
  try {
    result = await requestUoaRefreshTokens(tokenUrl, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${clientHash(settings)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        grant_type: UOA_TEAM_SESSION_GRANT,
        refresh_token: source.refreshToken,
        organization_id: input.target.organizationId,
        team_id: input.target.teamId,
      }),
    }, deps)
  } catch {
    throw new UoaTeamSessionError('TEAM_SWITCH_UNAVAILABLE')
  }
  if (!result.response.ok) {
    throw new UoaTeamSessionError(failureFor(result.response.status, await upstreamCode(result.response)))
  }
  let parsed: ReturnType<typeof parseUoaSessionExchange>
  try {
    parsed = parseUoaSessionExchange(result.payload as Parameters<typeof parseUoaSessionExchange>[0],
      settings, configUrl)
  } catch {
    throw new UoaTeamSessionError('TEAM_SWITCH_UNAVAILABLE')
  }
  const issued = parsed.exchange
  const selected = resolveExternalTeamSelection(issued.identity.team)
  const expected: UoaSessionIdentity = source.expectedIdentity
  // The new session must be this person's, on the exact team asked for, with a proof of its own.
  if (issued.identity.externalSubject !== expected.subject
    || selected.organizationId !== input.target.organizationId || selected.teamId !== input.target.teamId
    || !issued.assurance) {
    throw new UoaTeamSessionError('TEAM_SWITCH_UNAVAILABLE')
  }
  return {
    ...issued,
    teamDirectory: await fetchUoaTeamDirectory(settings, configUrl, parsed.accessToken, deps),
  }
}
