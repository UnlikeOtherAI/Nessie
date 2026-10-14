import type { PrismaClient } from '@prisma/client'
import type { MeMembership, MeResponse, SelectableTeam, UoaSessionIdentity } from '@nessie/schemas'

import { isAuthSessionRevoked } from './auth-session-registry.js'
import { loadUoaTeamDirectory, loadUserMemberships } from './auth.js'
import { loadLocalSessionScope } from './local-session-scope.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import { refreshTokenSelect, type RefreshTokenRecord } from './refresh-token-family.js'
import { identityFromCredential, loadBoundUoaCredential } from './refresh-token-uoa.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import { resolveUoaLocalSessionContext } from './uoa-session-context.js'
import { loadSelectableTeams } from './selectable-teams.js'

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
export type SignedInScope =
  | {
      context: SignedInContext
      identity: UoaSessionIdentity
      kind: 'uoa'
      uoaTeams: MeResponse['uoaTeams']
      selectableTeams: SelectableTeam[]
    }
  | {
      context: SignedInContext
      kind: 'local'
      memberships: MeMembership[]
      selectableTeams: SelectableTeam[]
    }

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
 * the signed-in person. `null` is a UOA session the refresh route would refuse
 * to renew, which every caller treats as signed out.
 */
export const loadSignedInScope = async (
  prisma: PrismaClient,
  record: RefreshTokenRecord,
  uoaDirectoryRefreshDeps: UoaDirectoryRefreshDeps = {},
): Promise<SignedInScope | null> => {
  if (record.providerType !== 'uoa') {
    const scope = await loadLocalSessionScope(prisma, record.userId)
    const memberships = await loadUserMemberships(prisma, record.userId, scope.teamId)
    return {
      context: {
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        teamId: scope.teamId,
      },
      kind: 'local',
      memberships,
      selectableTeams: await loadSelectableTeams(prisma, {
        organizationId: scope.organizationId, userId: record.userId,
      }),
    }
  }

  let identity: UoaSessionIdentity
  let context: SignedInContext
  try {
    identity = identityFromCredential(await loadBoundUoaCredential(prisma, record))
    const bound = await resolveUoaLocalSessionContext(prisma, {
      identity,
      userId: record.userId,
    })
    context = {
      organizationId: bound.organizationId,
      projectId: bound.projectId,
      teamId: bound.teamId,
    }
  } catch {
    return null
  }
  const { uoaTeams } = await loadUoaTeamDirectory(
    prisma,
    record.userId,
    { identity, organizationId: context.organizationId, providerType: record.providerType },
    uoaDirectoryRefreshDeps,
  )
  const selectableTeams = await loadSelectableTeams(prisma, {
    organizationId: context.organizationId, userId: record.userId, identity,
  }, uoaDirectoryRefreshDeps)
  return { context, identity, kind: 'uoa', uoaTeams, selectableTeams }
}
