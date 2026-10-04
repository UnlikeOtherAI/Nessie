import { Prisma, type MemberRole, type PrismaClient } from '@prisma/client'

import {
  createTeamEnvironmentInTransaction,
  projectOrganizationIntoTeam,
} from '@nessie/team-admin'
import {
  resolveExternalTeamSelection,
  type ExternalAuthTeam,
} from './identity-display.js'
import type { UoaTeamDirectoryEntry } from './uoa-team-directory.js'
import {
  NO_UOA_ROLE_CLAIMS,
  resolveUoaRoleClaims,
  type UoaRoleClaims,
} from './uoa-roles.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

const CREATED_AT_ASC = { createdAt: 'asc' } as const

export class TeamExternalBindingConflictError extends Error {
  constructor() {
    super('The selected external organization and team conflict with an existing team binding.')
    this.name = 'TeamExternalBindingConflictError'
  }
}

// A birth-time placeholder name: the UOA access token carries team ids
// only, so it is healed from UOA's verified team directory by
// `syncExternalTeamNames` (at login and token refresh), mirroring
// org-name healing. `Team.name`/`Project.name` for a UOA-bound team are
// non-authoritative mirrors of UOA's label.
const teamDisplayName = (externalTeamId: string): string =>
  `Team ${externalTeamId.slice(0, 8)}`

/**
 * Mirror UOA's team labels onto the local Team rows and their owning
 * Projects. `Team.name`/`Project.name` for a UOA-bound team are
 * non-authoritative display data (the same doctrine as `Organization.name`),
 * so this runs best-effort beside `syncExternalOrganizationNames` wherever
 * the verified team directory arrives, and only rewrites rows whose
 * stored name differs. An entry with a blank label never blanks a real name.
 */
export const syncExternalTeamNames = async (
  prisma: Pick<PrismaClient, 'team' | 'project'>,
  directory: UoaTeamDirectoryEntry[] | undefined,
): Promise<void> => {
  if (!directory) return
  const labelByExternalTeamId = new Map<string, string>()
  for (const entry of directory) {
    const label = entry.label?.trim()
    if (label) labelByExternalTeamId.set(entry.teamId, label)
  }
  for (const [externalTeamId, label] of labelByExternalTeamId) {
    await mirrorExternalTeamName(prisma, externalTeamId, label)
  }
}

/**
 * Write one UOA team label onto the local rows that mirror it: the Team
 * and the Project fabricated to hold it, which `createTeamEnvironment`
 * names identically (`docs/standards/team-model.md`). Shared with the
 * rename relay so a rename lands on exactly the rows the next directory sync
 * would heal — a rename that touched only the Team would be half-reverted the
 * moment either row was read for a label.
 */
export const mirrorExternalTeamName = async (
  prisma: Pick<PrismaClient, 'team' | 'project'>,
  externalTeamId: string,
  label: string,
): Promise<void> => {
  await prisma.team.updateMany({
    where: { externalTeamId, name: { not: label } },
    data: { name: label },
  })
  await prisma.project.updateMany({
    where: { teams: { some: { externalTeamId } }, name: { not: label } },
    data: { name: label },
  })
}

// The environment a login resolves to: the project/team plus its #general
// channel, the role the joining user should get in that team, and the verified
// UOA claims that are re-projected onto the memberships on every login.
export type TeamTarget = {
  projectId: string
  teamId: string
  channelId: string | null
  teamRole: MemberRole
  claims: UoaRoleClaims
}

const publicChannelId = async (
  prisma: Pick<PrismaClient, 'channel'>,
  teamId: string,
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: { teamId, visibility: 'public' },
    orderBy: CREATED_AT_ASC,
    select: { id: true },
  })
  return channel?.id ?? null
}

// One advisory lock per (external org, team) serializes the target
// existing-or-create branch across replicas and devices.
export const lockExternalTeam = async (
  transaction: Prisma.TransactionClient,
  externalOrgId: string | null,
  externalTeamId: string,
): Promise<void> => {
  await transaction.$queryRaw(Prisma.sql`
    SELECT 1
    FROM (
      SELECT pg_advisory_xact_lock(
        hashtextextended(
          ${`nessie:external-team:${externalOrgId ?? 'none'}:${externalTeamId}`},
          0
        )
      )
    ) AS acquired
  `)
}

// Create the project + team + #general channel for a brand-new team inside
// the shared org, bound to the UOA team id. The first person in owns it.
const createTeamEnvironment = async (
  transaction: Prisma.TransactionClient,
  input: { organizationId: string; externalTeamId: string; externalOrgId: string | null },
): Promise<{ projectId: string; teamId: string; channelId: string }> =>
  createTeamEnvironmentInTransaction(transaction, {
    ...input,
    name: teamDisplayName(input.externalTeamId),
  })

/**
 * The one exception to "a bound team's local row is born in materialization":
 * an organisation-wide team. Its flag is set only when it is created, and the
 * create relay (`POST /api/teams/teams`) is the only moment that knows it, so
 * the local environment is written there — after UOA has answered with the
 * team it created — and the creator's switch then joins the existing row.
 * Idempotent: a retried create, or a team somebody materialized first, is
 * marked rather than duplicated. Every active member of the organisation is
 * projected into it in the same transaction.
 */
export const materializeOrganizationWideTeam = async (
  prisma: PrismaClient,
  input: { externalOrgId: string; externalTeamId: string; name: string; organizationId: string },
): Promise<{ teamId: string }> => prisma.$transaction(async (tx) => {
  await lockExternalTeam(tx, input.externalOrgId, input.externalTeamId)
  const existing = await tx.team.findUnique({
    where: { externalTeamId: input.externalTeamId },
    select: { externalOrgId: true, id: true, project: { select: { organizationId: true } } },
  })
  if (
    existing
    && (existing.project.organizationId !== input.organizationId
      || existing.externalOrgId !== input.externalOrgId)
  ) {
    throw new TeamExternalBindingConflictError()
  }
  const teamId = existing
    ? (await tx.team.update({
        where: { id: existing.id },
        data: { organizationWide: true },
        select: { id: true },
      })).id
    : (await createTeamEnvironmentInTransaction(tx, {
        externalOrgId: input.externalOrgId,
        externalTeamId: input.externalTeamId,
        name: input.name,
        organizationId: input.organizationId,
        organizationWide: true,
      })).teamId
  await projectOrganizationIntoTeam(tx, { organizationId: input.organizationId, teamId })
  return { teamId }
}, AUTH_LOCK_TRANSACTION_OPTIONS)

// The target branch itself: join the existing bound team (validating the
// binding against this organization and selection), or provision a fresh
// project/team/#general owned by the first person in.
export const materializeTeamTargetInTransaction = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  externalTeamId: string,
  team: ExternalAuthTeam | undefined,
): Promise<TeamTarget> => {
  const externalOrgId = resolveExternalTeamSelection(team).organizationId
  const claims = resolveUoaRoleClaims(team, externalTeamId)
  const existing = await tx.team.findUnique({
    where: { externalTeamId: externalTeamId },
    select: {
      externalOrgId: true,
      externalTeamId: true,
      id: true,
      projectId: true,
      project: { select: { organizationId: true } },
    },
  })

  if (existing) {
    if (
      existing.project.organizationId !== organizationId
      || existing.externalTeamId !== externalTeamId
      || existing.externalOrgId !== externalOrgId
    ) {
      throw new TeamExternalBindingConflictError()
    }
    return {
      projectId: existing.projectId,
      teamId: existing.id,
      channelId: await publicChannelId(tx, existing.id),
      teamRole: claims.teamRole ?? 'member',
      claims,
    }
  }

  const created = await createTeamEnvironment(tx, {
    organizationId,
    externalTeamId,
    externalOrgId,
  })
  return {
    projectId: created.projectId,
    teamId: created.teamId,
    channelId: created.channelId,
    // The first person to materialize a team owns its team — but only
    // when UOA sent no role for it. A verified claim is the authority.
    teamRole: claims.teamRole ?? 'owner',
    claims,
  }
}

// Resolve the target team for the selected UOA team: an existing bound team
// (join it), or a freshly provisioned one (the first person owns it).
export const resolveTeamTarget = async (
  prisma: PrismaClient,
  organizationId: string,
  externalTeamId: string,
  team: ExternalAuthTeam | undefined,
): Promise<TeamTarget> => {
  const externalOrgId = resolveExternalTeamSelection(team).organizationId
  return prisma.$transaction(async (tx) => {
    await lockExternalTeam(tx, externalOrgId, externalTeamId)
    return materializeTeamTargetInTransaction(tx, organizationId, externalTeamId, team)
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
}

// The environment when no team was selected (non-UOA OIDC, single-env, or a
// magic-link that skipped the chooser): the user's existing team, else the shared
// org's default team — preserving pre-team auto-provisioning.
//
// Both lookups refuse a UOA-bound Team (`externalTeamId` non-null). A principal
// that arrived without a UOA team selection has nothing UOA asserted about
// them, so landing them in a UOA-owned team would grant local membership of it
// with no relay and no subject assertion (2026-09-05 review, FO2-4). With only
// bound teams in the organisation this returns null, and the caller answers
// with its own refusal rather than picking one.
export const resolveDefaultTarget = async (
  prisma: Pick<PrismaClient, 'channel' | 'team' | 'teamMember'>,
  organizationId: string,
  userId: string | undefined,
): Promise<TeamTarget | null> => {
  if (userId) {
    const membership = await prisma.teamMember.findFirst({
      where: {
        userId,
        team: { externalTeamId: null, project: { organizationId } },
      },
      orderBy: CREATED_AT_ASC,
      select: { teamId: true, team: { select: { projectId: true } } },
    })
    if (membership) {
      return {
        projectId: membership.team.projectId,
        teamId: membership.teamId,
        channelId: await publicChannelId(prisma, membership.teamId),
        teamRole: 'member',
        claims: NO_UOA_ROLE_CLAIMS,
      }
    }
  }

  // `systemManaged` excludes the shared-channel root and the Personal
  // Assistant's team: neither is a team a person works in.
  const defaultTeam = await prisma.team.findFirst({
    where: { externalTeamId: null, systemManaged: false, project: { organizationId } },
    orderBy: CREATED_AT_ASC,
    select: { id: true, projectId: true },
  })
  if (!defaultTeam) {
    return null
  }
  return {
    projectId: defaultTeam.projectId,
    teamId: defaultTeam.id,
    channelId: await publicChannelId(prisma, defaultTeam.id),
    teamRole: 'member',
    claims: NO_UOA_ROLE_CLAIMS,
  }
}
