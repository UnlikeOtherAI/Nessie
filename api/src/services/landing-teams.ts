import type { PrismaClient } from '@prisma/client'
import type { LandingTeam } from '@nessie/schemas'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'

import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import {
  loadSignedInScope,
  readLiveRefreshSession,
  type SignedInScope,
} from './signed-in-scope.js'
import { isSoleTeamInItsOrganisation, tenantTeamOrigin } from './tenant-host-address.js'

/** Where a team is entered once the app has it; the same path every switch lands on. */
const TEAM_LANDING_PATH = '/channels'

export type LandingTeamsDeps = {
  /** The app's canonical origin (`NESSIE_ADMIN_PUBLIC_URL`); null means no fallback link. */
  adminOrigin: string | null
  /** `NESSIE_TEAM_HOST_BASE_DOMAIN`; unset means no team has its own address. */
  teamHostBaseDomain: string | undefined
  /** UOA's address labels for a team id, or null when it has none or UOA is unreachable. */
  resolveTeamAddress: (
    externalTeamId: string,
  ) => Promise<{ teamSlug: string; orgSlug: string } | null>
  uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
  /** Injected only by tests; production uses the canonical live-team reader. */
  readTeamPeople?: typeof listLiveTeamPeopleWithNames
  now?: Date
}

/** A landing entry before its link is resolved, keyed so two sign-ins never list one team twice. */
type LandingCandidate = {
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
  /** Every UOA team listed, across all of this browser's sign-ins. */
  listed: ReadonlyArray<{ organizationId: string; teamId: string }>,
): Promise<LandingTeam | null> => {
  // The address has to come from `resolveTeamAddress`, not from the labels in
  // the directory, even though UOA sends those so a product "can build the
  // address without a second lookup".
  //
  // UOA sends them for every organisation this person belongs to. This
  // deployment can only SERVE the ones on its own UOA client domain: the
  // resolver behind the hostname, the TLS gate that mints its certificate and
  // this lookup are all `/domain/*` reads scoped to `UOA_DOMAIN`. For an
  // organisation founded on another product's domain the labels are real and
  // the hostname is not — `<team>.<org>.<base>` fails the TLS handshake,
  // because the gate refuses to have a certificate issued for it. A link built
  // from the labels alone is therefore a dead link, which is worse than the
  // app-wide one it replaced.
  //
  // So the lookup is the test as well as the answer: a team this deployment
  // cannot address falls back to the app, exactly as it did before.
  const address = deps.teamHostBaseDomain && candidate.externalTeamId
    ? await deps.resolveTeamAddress(candidate.externalTeamId)
    : null
  // The only team listed in its organisation is entered at the organisation's
  // own address. Counted across every sign-in on purpose: with two accounts in
  // one organisation, that address would open whichever account is current,
  // which need not be the one whose team was clicked.
  const href = address && deps.teamHostBaseDomain && candidate.externalTeamId
    ? `${tenantTeamOrigin({
      baseDomain: deps.teamHostBaseDomain,
      orgSlug: address.orgSlug,
      soleInOrganisation: isSoleTeamInItsOrganisation(listed, candidate.externalTeamId),
      teamSlug: address.teamSlug,
    })}${TEAM_LANDING_PATH}`
    : fallbackHref
  if (!href) return null
  return {
    label: candidate.label,
    ...(candidate.orgName ? { orgName: candidate.orgName } : {}),
    ...(candidate.avatarImageUrl ? { avatarImageUrl: candidate.avatarImageUrl } : {}),
    active: candidate.active,
    href,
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
  rawTokens: readonly string[],
  deps: LandingTeamsDeps,
): Promise<LandingTeam[]> => {
  const now = deps.now ?? new Date()
  const candidates = new Map<string, LandingCandidate>()
  for (const rawToken of rawTokens) {
    const record = await readLiveRefreshSession(prisma, rawToken, now)
    if (!record) continue
    const scope = await loadSignedInScope(
      prisma,
      record,
      deps.uoaDirectoryRefreshDeps,
      deps.readTeamPeople ?? listLiveTeamPeopleWithNames,
    )
    if (!scope) continue
    const found = scope.kind === 'uoa' ? uoaCandidates(scope) : localCandidates(scope)
    for (const candidate of found) {
      const seen = candidates.get(candidate.key)
      if (!seen) candidates.set(candidate.key, candidate)
      else if (candidate.active) seen.active = true
    }
  }
  const ordered = [...candidates.values()].sort(
    (left, right) => Number(right.active) - Number(left.active),
  )
  const fallbackHref = appHref(deps.adminOrigin)
  const listed = ordered.flatMap((candidate) =>
    candidate.externalOrgId && candidate.externalTeamId
      ? [{ organizationId: candidate.externalOrgId, teamId: candidate.externalTeamId }]
      : [])
  const teams = await Promise.all(
    ordered.map((candidate) => toLandingTeam(candidate, deps, fallbackHref, listed)),
  )
  return teams.filter((team): team is LandingTeam => team !== null)
}
