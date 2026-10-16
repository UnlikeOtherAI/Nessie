import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord } from '@nessie/schemas'
import { isUoaDeploymentConfigured } from '@nessie/runtime'
import {
  NESSIE_ORGANIZATION_MANAGE_CAPABILITY,
  NESSIE_UOA_ROLE_GRANTS,
} from './organization-administration-authority.js'
import { uoaRoleHoldsCapability } from './uoa-role-capabilities.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { listOrganisationMembers } from './uoa-org-members.js'
import { UoaRosterIdentityError, UoaRosterUnavailableError, type UoaRosterDeps,
} from './uoa-org-roster.js'

type MemberPage = { items: TeamMemberRecord[]; meta: { hasMore: boolean; nextCursor?: string | null } }

export type NotificationRecipientsPrisma = Pick<PrismaClient,
  'organization' | 'organizationMember' | 'organizationPrincipal' | 'team' | 'teamMember'>

export type NotificationRosterReaders = {
  readOrganization?: (externalOrgId: string, cursor?: string) => Promise<MemberPage>
  readTeam?: (team: { externalOrgId: string; externalTeamId: string }, cursor?: string) => Promise<MemberPage>
}

export type NotificationRecipientDeps = Omit<UoaRosterDeps, 'subjectAssertion'> & NotificationRosterReaders

/** Current stable local recipients from one exact team, for team-owned notices. */
export const listNotificationTeamPeople = async (
  prisma: NotificationRecipientsPrisma,
  input: { organizationId: string; teamId: string },
  deps: NotificationRecipientDeps = {},
): Promise<string[]> => {
  const [organization, team] = await Promise.all([
    prisma.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } }),
  ])
  if (!organization || !team) return []

  if (!organization.externalOrgId) {
    if (team.externalOrgId !== null || team.externalTeamId !== null) {
      throw new UoaRosterIdentityError('The selected team has an UnlikeOtherAI binding without a bound organization.')
    }
    if (deps.uoaConfigured ?? isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local identity or team membership rows.')
    }
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } }, select: { userId: true },
    })
    return members.map(({ userId }) => userId)
  }
  if (team.externalOrgId !== organization.externalOrgId || !team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has an incomplete or mismatched UnlikeOtherAI binding.')
  }
  const readTeam = deps.readTeam ?? (async (
    target: { externalOrgId: string; externalTeamId: string }, cursor?: string,
  ) => {
    const page = await listTeamMembers(target, { limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}) }, deps)
    return { items: page.items, meta: page.meta }
  })
  const people = await readAllPages((cursor) => readTeam({
    externalOrgId: organization.externalOrgId!, externalTeamId: team.externalTeamId!,
  }, cursor))
  const activeSubjects = people.filter((person) => person.status === 'ACTIVE').map(({ uoaSub }) => uoaSub)
  if (activeSubjects.length === 0) return []
  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId: input.organizationId, uoaSub: { in: activeSubjects } },
    select: { userId: true, uoaSub: true },
  })
  const localIds = new Map(principals.flatMap((principal) => principal.uoaSub
    ? [[principal.uoaSub, principal.userId] as const] : []))
  return [...new Set(activeSubjects.flatMap((subject) => {
    const userId = localIds.get(subject)
    return userId ? [userId] : []
  }))]
}

/**
 * Current owners/admins for machine-generated notification delivery. Bound
 * reads use the explicitly enabled domain-backend read mode: the exact org
 * roster, optionally intersected with one exact team's roster. This helper is
 * read-only and never accepts or falls back to a human assertion. Existing
 * local principal references are joined only to create Nessie alert rows.
 */
export const listNotificationOrganizationAdmins = async (
  prisma: NotificationRecipientsPrisma,
  input: { organizationId: string; teamId?: string },
  deps: NotificationRecipientDeps = {},
): Promise<string[]> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return []

  const team = input.teamId ? await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true },
  }) : null
  if (input.teamId && !team) return []

  if (!organization.externalOrgId) {
    if (team && (team.externalOrgId !== null || team.externalTeamId !== null)) {
      throw new UoaRosterIdentityError('The selected team has an UnlikeOtherAI binding without a bound organization.')
    }
    if (deps.uoaConfigured ?? isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local identity or team membership rows.')
    }
    const admins = await prisma.organizationMember.findMany({
      where: { organizationId: input.organizationId, deactivatedAt: null, role: { in: ['owner', 'admin'] } },
      select: { userId: true },
    })
    if (!input.teamId) return admins.map(({ userId }) => userId)
    const teamPeople = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, userId: { in: admins.map(({ userId }) => userId) } },
      select: { userId: true },
    })
    return teamPeople.map(({ userId }) => userId)
  }

  let selectedTeam: { externalOrgId: string; externalTeamId: string } | undefined
  if (input.teamId) {
    if (team?.externalOrgId !== organization.externalOrgId || !team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team has no complete UnlikeOtherAI binding.')
    }
    selectedTeam = { externalOrgId: organization.externalOrgId, externalTeamId: team.externalTeamId }
  }

  const readOrganization = deps.readOrganization ?? (async (externalOrgId: string, cursor?: string) => {
    const page = await listOrganisationMembers(externalOrgId, {
      limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}),
    }, deps)
    return { items: page.items, meta: page.meta }
  })
  const readTeam = deps.readTeam ?? (async (
    team: { externalOrgId: string; externalTeamId: string }, cursor?: string,
  ) => {
    const page = await listTeamMembers(team, {
      limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}),
    }, deps)
    return { items: page.items, meta: page.meta }
  })

  const orgPeople = await readAllPages((cursor) => readOrganization(organization.externalOrgId!, cursor))
  const liveAdmins = orgPeople.filter((person) => person.status === 'ACTIVE'
    && uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'org', person.orgRole,
      NESSIE_ORGANIZATION_MANAGE_CAPABILITY))
  const allowedSubjects = selectedTeam
    ? new Set((await readAllPages((cursor) => readTeam(selectedTeam!, cursor)))
      .filter((person) => person.status === 'ACTIVE').map(({ uoaSub }) => uoaSub))
    : null
  const subjects = liveAdmins.flatMap(({ uoaSub }) =>
    !allowedSubjects || allowedSubjects.has(uoaSub) ? [uoaSub] : [])
  if (subjects.length === 0) return []
  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId: input.organizationId, uoaSub: { in: subjects } },
    select: { userId: true, uoaSub: true },
  })
  const localIds = new Map(principals.flatMap((principal) => principal.uoaSub
    ? [[principal.uoaSub, principal.userId] as const] : []))
  return [...new Set(subjects.flatMap((subject) => {
    const userId = localIds.get(subject)
    return userId ? [userId] : []
  }))]
}

const readAllPages = async (
  readPage: (cursor?: string) => Promise<MemberPage>,
): Promise<TeamMemberRecord[]> => {
  const members: TeamMemberRecord[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const page = await readPage(cursor)
    members.push(...page.items)
    if (!page.meta.hasMore) return members
    const next = page.meta.nextCursor
    if (!next || seen.has(next)) break
    seen.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete notification roster.')
}
