import type { PrismaClient } from '@prisma/client'
import type { LandingTeam, TeamInterface } from '@nessie/schemas'

import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import {
  loadSignedInScope,
  readLiveRefreshSession,
  type SignedInScope,
} from './signed-in-scope.js'
import { tenantTeamPathUrl } from './tenant-host-address.js'
import type { PresentedRefreshCookie } from '../lib/refresh-cookie.js'
import { landingEntryHref, loadLandingEntrySource, type LandingEntrySource } from './landing-entry.js'

/** Where a team is entered once the app has it; the same path every switch lands on. */
const TEAM_LANDING_PATH = '/channels'

export type LandingTeamsDeps = {
  authSecret: string
  /** The app's canonical origin (`NESSIE_ADMIN_PUBLIC_URL`); null means no fallback link. */
  adminOrigin: string | null
  /** `NESSIE_TEAM_HOST_BASE_DOMAIN`; unset means no team has its own address. */
  teamHostBaseDomain: string | undefined
  /** UOA's address labels for a team id, or null when it has none or UOA is unreachable. */
  resolveTeamAddress: (
    externalTeamId: string,
  ) => Promise<{ teamSlug: string; orgSlug: string } | null>
  /**
   * The family address of a team whose interface has one (a family), or null
   * for a team opened at its tenant address (team-app-address.ts).
   */
  resolveInterfaceAppUrl?: (externalTeamId: string) => Promise<string | null>
  uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
  /** The app of the page asking (`appOfRequest`): only its sign-ins' teams are listed. */
  here?: TeamInterface | null
  now?: Date
}

/** A landing entry before its link is resolved, keyed so two sign-ins never list one team twice. */
type LandingCandidate = {
  source?: LandingEntrySource
  localTeamId?: string
  active: boolean
  avatarImageUrl?: string
  /** The UOA organisation that team is in; absent for a local team. */
  externalOrgId?: string
  /** The UOA team id whose address the link may use; absent for a local team. */
  externalTeamId?: string
  key: string
  label: string
  orgName?: string
}

const appHref = (adminOrigin: string | null): string | null => {
  if (!adminOrigin) return null
  try {
    return new URL(TEAM_LANDING_PATH, adminOrigin).href
  } catch {
    return null
  }
}

const uoaCandidates = (scope: Extract<SignedInScope, { kind: 'uoa' }>): LandingCandidate[] =>
  (scope.uoaTeams ?? []).map((team) => ({
    active: team.active,
    ...(team.avatarImageUrl ? { avatarImageUrl: team.avatarImageUrl } : {}),
    externalOrgId: team.organizationId,
    externalTeamId: team.teamId,
    key: `uoa:${team.organizationId}:${team.teamId}`,
    label: team.label,
    ...(team.orgName ? { orgName: team.orgName } : {}),
  }))

/**
 * A no-IdP install's teams are Nessie's own rows, so they come from the
 * membership tree `/api/auth/me` reads. The active team is the one a refresh
 * of this session lands on (`loadLocalSessionScope`). Local teams have no
 * address and no public avatar.
 */
const localCandidates = (scope: Extract<SignedInScope, { kind: 'local' }>): LandingCandidate[] => {
  const candidates: LandingCandidate[] = []
  for (const organisation of scope.memberships) {
    for (const project of organisation.projects) {
      for (const team of project.teams) {
        const label = team.teamName ?? project.projectName
        if (!label) continue
        candidates.push({
          active: team.teamId === scope.context.teamId,
          key: `local:${team.teamId}`,
          localTeamId: team.teamId,
          label,
          ...(organisation.organizationName ? { orgName: organisation.organizationName } : {}),
        })
      }
    }
  }
  return candidates
}

const toLandingTeam = async (
  candidate: LandingCandidate,
  deps: LandingTeamsDeps,
  fallbackHref: string | null,
): Promise<LandingTeam> => {
  // UOA's domain lookup verifies that this deployment serves the address.
  // Directory labels alone may belong to another product's client domain.
  // A family has no tenant address; its tile opens the family address.
  const interfaceUrl = candidate.externalTeamId && deps.resolveInterfaceAppUrl
    ? await deps.resolveInterfaceAppUrl(candidate.externalTeamId) : null
  const address = !interfaceUrl && deps.teamHostBaseDomain && candidate.externalTeamId
    ? await deps.resolveTeamAddress(candidate.externalTeamId)
    : null
  const teamUrl = interfaceUrl ?? (address && deps.teamHostBaseDomain
    ? tenantTeamPathUrl({
      baseDomain: deps.teamHostBaseDomain,
      orgSlug: address.orgSlug,
      teamSlug: address.teamSlug,
    }) : null)
  const href = teamUrl ? `${teamUrl}${TEAM_LANDING_PATH}`
    : deps.teamHostBaseDomain && candidate.externalTeamId ? null : fallbackHref
  const canonicalOrigin = fallbackHref ? new URL(fallbackHref).origin : null
  const target = candidate.externalOrgId && candidate.externalTeamId
    ? { kind: 'uoa' as const, organizationId: candidate.externalOrgId, teamId: candidate.externalTeamId }
    : candidate.localTeamId ? { kind: 'local' as const, teamId: candidate.localTeamId } : null
  const entryHref = href && canonicalOrigin && candidate.source && target
    ? landingEntryHref({ ...candidate.source, canonicalOrigin, targetHref: href, target }, deps.authSecret) : null
  return {
    label: candidate.label,
    ...(candidate.orgName ? { orgName: candidate.orgName } : {}),
    ...(candidate.avatarImageUrl ? { avatarImageUrl: candidate.avatarImageUrl } : {}),
    active: candidate.active,
    href,
    entryHref,
  }
}

/**
 * Every team the holder of these refresh cookies belongs to, shaped for the
 * public landing — one browser can be signed into several accounts, and each
 * of their teams is somewhere this person can go. An absent, expired, revoked
 * or unbindable session contributes nothing, never an error, so a signed-out
 * browser simply draws nothing. A team two of the sign-ins share is listed
 * once, and each account's current team comes first.
 */
export const readLandingTeams = async (
  prisma: PrismaClient,
  cookies: readonly PresentedRefreshCookie[],
  deps: LandingTeamsDeps,
): Promise<LandingTeam[]> => {
  const now = deps.now ?? new Date()
  const candidates = new Map<string, LandingCandidate>()
  for (const cookie of cookies) {
    const record = await readLiveRefreshSession(prisma, cookie.rawToken, now)
    if (!record) continue
    const scope = await loadSignedInScope(prisma, record, deps.uoaDirectoryRefreshDeps)
    // A sign-in of the other app lists nothing here (docs/standards/team-hosts.md, "Two apps, one sign-in").
    if (!scope || (deps.here != null && scope.app !== deps.here)) continue
    const source = await loadLandingEntrySource(prisma, record, scope, cookie.slot, now)
    if (!source) continue
    const found = scope.kind === 'uoa' ? uoaCandidates(scope) : localCandidates(scope)
    for (const candidate of found) {
      const seen = candidates.get(candidate.key)
      if (!seen || (candidate.active && !seen.active)) candidates.set(candidate.key, { ...candidate, source })
    }
  }
  const ordered = [...candidates.values()].sort(
    (left, right) => Number(right.active) - Number(left.active),
  )
  const fallbackHref = appHref(deps.adminOrigin)
  const teams = await Promise.all(
    ordered.map((candidate) => toLandingTeam(candidate, deps, fallbackHref)),
  )
  return teams
}
