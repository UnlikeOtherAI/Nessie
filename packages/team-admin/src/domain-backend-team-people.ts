import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord } from '@nessie/schemas'
import { isUoaDeploymentConfigured } from '@nessie/runtime'

import { listTeamMembers, readAllUoaRosterPages } from './uoa-org-roster-pages.js'
import { UoaRosterIdentityError, type UoaRosterDeps } from './uoa-org-roster.js'

type MemberPage = { items: TeamMemberRecord[]; meta: { hasMore: boolean; nextCursor?: string | null } }

export type DomainBackendTeamPeoplePrisma = Pick<PrismaClient,
  'organization' | 'organizationPrincipal' | 'team' | 'teamMember'>

export type DomainBackendTeamPerson = {
  userId: string
  email: string | null
  orgRole: string | null
  teamRole: string | null
}

export type DomainBackendTeamPeopleDeps = UoaRosterDeps & {
  /** Test seam; production reads the canonical paginated UOA team roster. */
  readTeam?: (
    team: { externalOrgId: string; externalTeamId: string },
    cursor?: string,
  ) => Promise<MemberPage>
}

/**
 * Read people for a server-owned operation scoped to one exact local team.
 * Bound mode uses UOA's domain-backend read, then joins stable local principals;
 * local membership and email rows are read only in a genuine no-UOA install.
 */
export const listDomainBackendTeamPeople = async (
  prisma: DomainBackendTeamPeoplePrisma,
  input: { organizationId: string; teamId: string },
  deps: DomainBackendTeamPeopleDeps = {},
): Promise<DomainBackendTeamPerson[]> => {
  const [organization, team] = await Promise.all([
    prisma.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } }),
  ])
  if (!organization || !team) return []

  if (!organization.externalOrgId) {
    if (team.externalOrgId !== null || team.externalTeamId !== null) {
      throw new UoaRosterIdentityError('The selected team has a UOA binding without a bound organization.')
    }
    if (deps.uoaConfigured ?? isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local identity or team membership rows.')
    }
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } }, select: { role: true, userId: true, user: { select: { email: true,
        organizationMembers: { where: { organizationId: input.organizationId, deactivatedAt: null },
          take: 1, select: { role: true } },
      } } },
    })
    return members.map(({ role, userId, user }) => ({
      userId, email: user.email, orgRole: user.organizationMembers[0]?.role ?? null, teamRole: role,
    }))
  }
  if (team.externalOrgId !== organization.externalOrgId || !team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has an incomplete or mismatched UOA binding.')
  }

  const readTeam = deps.readTeam ?? (async (
    target: { externalOrgId: string; externalTeamId: string }, cursor?: string,
  ) => {
    const page = await listTeamMembers(target, {
      limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}),
    }, deps)
    return { items: page.items, meta: page.meta }
  })
  const livePeople = await readAllUoaRosterPages((cursor) => readTeam({
    externalOrgId: organization.externalOrgId!, externalTeamId: team.externalTeamId!,
  }, cursor))
  const activePeople = livePeople.filter((person) => person.status === 'ACTIVE')
  if (activePeople.length === 0) return []

  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId: input.organizationId,
      uoaSub: { in: activePeople.map(({ uoaSub }) => uoaSub) } },
    select: { userId: true, uoaSub: true },
  })
  const userBySubject = new Map(principals.flatMap((principal) => principal.uoaSub
    ? [[principal.uoaSub, principal.userId] as const] : []))
  return [...new Map(activePeople.flatMap((person) => {
    const userId = userBySubject.get(person.uoaSub)
    return userId ? [[userId, {
      userId, email: person.email ?? null, orgRole: person.orgRole ?? null, teamRole: person.teamRole ?? null,
    }] as const] : []
  })).values()]
}
