import type { PrismaClient } from '@prisma/client'
import type { MeMembership, MeResponse, TeamInterface, UoaSessionIdentity } from '@nessie/schemas'
import { isUoaAuthorizationUnavailableRejection, UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError } from '@nessie/runtime'

import { isAuthSessionRevoked, readSessionApps } from './auth-session-registry.js'
import { loadUoaTeamDirectory, loadUserMemberships } from './auth.js'
import { scopeMeToApp } from './me-app-scope.js'
import { loadLocalSessionScope } from './local-session-scope.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import { readReplayDescendant, refreshTokenSelect, type RefreshTokenRecord } from './refresh-token-family.js'
import { identityFromCredential, loadBoundUoaCredential, UoaRefreshBindingError } from './refresh-token-uoa.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import { resolveUoaLocalSessionContext, UoaLocalSessionBindingError } from './uoa-session-context.js'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'

/** A failed live authority read must not be presented as an ended sign-in. */
export class SignedInScopeUnavailableError extends Error {
  constructor(cause: unknown) {
    super('The current sign-in could not be verified.', { cause })
    this.name = 'SignedInScopeUnavailableError'
  }
}

const refuseOrThrow = (error: unknown): null => {
  if (error instanceof UoaSessionAdmissionError) {
    if (error.reason === 'refused') return null
    throw new SignedInScopeUnavailableError(error)
  }
  if (error instanceof UoaOrgRequestUnavailableError) throw new SignedInScopeUnavailableError(error)
  if (error instanceof UoaOrgRequestRejectedError) {
    if (isUoaAuthorizationUnavailableRejection(error)) throw new SignedInScopeUnavailableError(error)
    return null
  }
  if (error instanceof UoaRefreshBindingError || error instanceof UoaLocalSessionBindingError) return null
  throw error
}

/** The team a refresh of a sign-in lands on. */
export type SignedInContext = {
  organizationId: string
  projectId: string
  teamId: string
}

/**
 * What one live sign-in can reach, read from its refresh session rather than
 * from an access token: the public landing and the account switcher both
 * describe sign-ins this browser holds but is not currently using.
 */
export type SignedInScope = {
  /** The app the sign-in belongs to; its teams below are that app's only. */
  app: TeamInterface
} & (
  | {
      context: SignedInContext
      identity: UoaSessionIdentity
      kind: 'uoa'
      uoaTeams: MeResponse['uoaTeams']
    }
  | {
      context: SignedInContext
      kind: 'local'
      memberships: MeMembership[]
    }
)

/**
 * The live refresh session a cookie names, read without consuming it.
 *
 * Reading must never rotate: the refresh cookie is shared with the app, and a
 * rotation here would race the app's own page-load refresh on the same family
 * — the failure `TenantHostGate` already had to avoid (`TEAM_SWITCH_CONFLICT`).
 * A rotated predecessor is revoked, so a replayed old cookie reads as signed
 * out rather than tripping reuse detection.
 */
export const readLiveRefreshSession = async (
  prisma: PrismaClient,
  rawToken: string,
  now: Date,
): Promise<RefreshTokenRecord | null> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: refreshTokenSelect,
  }) as RefreshTokenRecord | null
  if (!record || record.revokedAt || record.expiresAt <= now) return null
  if (await isAuthSessionRevoked(prisma, record.sessionId)) return null
  return record
}

/** Explicit entry may inspect the same recent predecessor ordinary refresh accepts. */
export const readReplayableRefreshSession = async (
  prisma: PrismaClient, rawToken: string, authSecret: string, now: Date,
): Promise<RefreshTokenRecord | null> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) }, select: refreshTokenSelect,
  }) as RefreshTokenRecord | null
  if (!record || await isAuthSessionRevoked(prisma, record.sessionId)) return null
  if (record.revokedAt || record.replacedById) {
    const replay = await readReplayDescendant(prisma, { authSecret, root: record, rootRawToken: rawToken, now })
    return replay.ok ? replay.record : null
  }
  return record.expiresAt > now ? record : null
}

/**
 * Whether the sign-in a cookie names is over for good: the token is unknown,
 * or its whole family holds no live row, or its session was revoked.
 *
 * A cookie that merely fails `readLiveRefreshSession` is not enough — a tab
 * that rotated the family a moment ago leaves this request carrying the
 * consumed predecessor while the family lives on under a newer value.
 */
export const isRefreshSignInEnded = async (
  prisma: PrismaClient,
  rawToken: string,
  now: Date,
): Promise<boolean> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { familyId: true, sessionId: true },
  })
  if (!record) return true
  if (await isAuthSessionRevoked(prisma, record.sessionId)) return true
  const live = await prisma.refreshToken.findFirst({
    where: { familyId: record.familyId, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  })
  return live === null
}

/**
 * The scope of a live sign-in, read the way `GET /api/auth/me` reads it for
 * the signed-in person. Listing is best effort; explicit entry uses strict
 * failure handling so temporary authority failures remain retryable.
 */
export const loadSignedInScope = async (
  prisma: PrismaClient,
  record: RefreshTokenRecord,
  uoaDirectoryRefreshDeps: UoaDirectoryRefreshDeps = {},
  options: { strict?: boolean } = {},
): Promise<SignedInScope | null> => {
  // A sign-in's teams are its own app's (docs/standards/team-hosts.md, "Two apps, one sign-in").
  const app = (await readSessionApps(prisma, [record.sessionId])).get(record.sessionId) ?? 'work'
  if (record.providerType !== 'uoa') {
    const [scope, memberships] = await Promise.all([
      loadLocalSessionScope(prisma, record.userId, app),
      loadUserMemberships(prisma, record.userId),
    ])
    const scoped = await scopeMeToApp(prisma, { app, userId: record.userId, teamInterface: app, memberships,
      uoaTeams: undefined, uoaPendingInvites: undefined })
    return {
      app,
      context: {
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        teamId: scope.teamId,
      },
      kind: 'local',
      memberships: scoped.memberships,
    }
  }

  let identity: UoaSessionIdentity
  let context: SignedInContext
  try {
    identity = identityFromCredential(await loadBoundUoaCredential(prisma, record))
    // The account must be able to hydrate its canonical profile as well as its
    // team. A legacy family cannot acquire original proof by being listed.
    if (!identity.assuranceCredentialId) return null
    const bound = await resolveUoaLocalSessionContext(prisma, {
      identity,
      userId: record.userId,
    }, uoaDirectoryRefreshDeps)
    context = {
      organizationId: bound.organizationId,
      projectId: bound.projectId,
      teamId: bound.teamId,
    }
  } catch (error) {
    return options.strict ? refuseOrThrow(error) : null
  }
  try {
    const { uoaTeams } = await loadUoaTeamDirectory(
      prisma,
      record.userId,
      { identity, organizationId: context.organizationId, providerType: record.providerType },
      uoaDirectoryRefreshDeps,
    )
    const scoped = await scopeMeToApp(prisma, { app, userId: record.userId, teamInterface: app, memberships: [],
      uoaTeams, uoaPendingInvites: undefined })
    return { app, context, identity, kind: 'uoa', uoaTeams: scoped.uoaTeams }
  } catch (error) {
    if (options.strict) return refuseOrThrow(error)
    throw error
  }
}
