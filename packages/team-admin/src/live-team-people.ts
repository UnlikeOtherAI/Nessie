import type { PrismaClient } from '@prisma/client'
import { isUoaDeploymentConfigured, resolveStoredUoaSessionIdentity } from '@nessie/runtime'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import {
  UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps,
} from './uoa-org-roster.js'

export type LiveTeamPerson = { userId: string }
export type LiveTeamPersonWithName = LiveTeamPerson & {
  displayName: string | null
  email: string | null
  avatarImageUrl: string | null
  avatarAttachmentId?: string | null
  orgRole: string | null
  teamRole: string | null
}
export type LiveTeamDirectoryPerson = Omit<LiveTeamPersonWithName, 'userId'> & {
  /** Null when no stable product principal has been materialized for this UOA subject. */
  userId: string | null
  uoaSub: string | null
}
export type LiveTeamPeopleInput = {
  /** Explicit opt-in for server-owned background work; a userId alone never enables this mode. */
  allowStoredIdentity?: boolean
  organizationId: string
  teamId: string
  userId?: string
  uoaIdentity?: UoaSessionIdentity
}
export type LiveTeamPeoplePrisma = Pick<PrismaClient,
  'organization' | 'organizationPrincipal' | 'productAccountLink' | 'team' | 'teamMember'>

/** Complete current exact-team directory; stable product principal linkage is optional. */
export const listLiveTeamDirectoryWithNames = async (
  prisma: LiveTeamPeoplePrisma,
  input: LiveTeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<LiveTeamDirectoryPerson[]> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return []
  const externalOrgId = team.project.organization.externalOrgId
  const hasTeamBinding = team.externalOrgId !== null || team.externalTeamId !== null
  if (!externalOrgId && hasTeamBinding) {
    throw new UoaRosterIdentityError('The selected team has an UnlikeOtherAI binding without a bound organization.')
  }
  if (externalOrgId && (team.externalOrgId !== externalOrgId || !team.externalTeamId)) {
    throw new UoaRosterIdentityError('The selected team has an incomplete or mismatched UnlikeOtherAI binding.')
  }
  if (!externalOrgId && !hasTeamBinding) {
    if (deps.uoaConfigured ?? isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local identity or team membership rows.')
    }
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } },
      select: { role: true, user: { select: { id: true, displayName: true, email: true, avatarUrl: true,
        avatarAttachmentId: true,
        organizationMembers: { where: { organizationId: input.organizationId, deactivatedAt: null },
          take: 1, select: { role: true } } } } },
    })
    return members.map((member) => ({
      userId: member.user.id,
      uoaSub: null,
      displayName: member.user.displayName,
      email: member.user.email,
      avatarImageUrl: member.user.avatarUrl ?? null,
      ...(member.user.avatarAttachmentId ? { avatarAttachmentId: member.user.avatarAttachmentId } : {}),
      orgRole: member.user.organizationMembers[0]?.role ?? null,
      teamRole: member.role,
    }))
  }
  // The organization and team bindings were validated together above; neither
  // a legacy unbound container nor a partial team binding enables local mode.
  if (!externalOrgId || !team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has no complete UnlikeOtherAI binding.')
  }
  const rosterTeam = { externalOrgId, externalTeamId: team.externalTeamId }
  const uoaIdentity = input.uoaIdentity ?? (input.allowStoredIdentity && input.userId
    ? await resolveStoredUoaSessionIdentity(prisma, {
      organizationId: input.organizationId,
      userId: input.userId,
    })
    : null)
  if (!uoaIdentity) {
    throw new UoaRosterIdentityError('A current UnlikeOtherAI team identity is required to read this team roster.')
  }
  const subjectDeps = withUoaRosterSubjectAssertion(rosterTeam, uoaIdentity, deps)
  const people: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }
    const page = await listTeamMembers(rosterTeam, query, subjectDeps)
    people.push(...page.items.filter((person) => person.status === 'ACTIVE'))
    if (!page.meta.hasMore) {
      const principals = await prisma.organizationPrincipal.findMany({
        where: { organizationId: input.organizationId,
          uoaSub: { in: people.map((person) => person.uoaSub) } },
        select: { userId: true, uoaSub: true },
      })
      const ids = new Map(principals.flatMap((principal) => principal.uoaSub
        ? [[principal.uoaSub, principal.userId] as const] : []))
      return people.map((person) => ({
        userId: ids.get(person.uoaSub) ?? null,
        uoaSub: person.uoaSub,
        displayName: person.displayName ?? null,
        email: person.email ?? null,
        avatarImageUrl: person.avatarImageUrl ?? null,
        orgRole: person.orgRole ?? null,
        teamRole: person.teamRole ?? null,
      }))
    }
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}

/** Current exact-team people with stable local principal IDs, when available. */
export const listLiveTeamPeopleWithNames = async (
  prisma: LiveTeamPeoplePrisma,
  input: LiveTeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPersonWithName[]> => (await listLiveTeamDirectoryWithNames(prisma, input, deps))
  .flatMap(({ uoaSub: _uoaSub, userId, ...person }) => userId ? [{ userId, ...person }] : [])

/** Current exact-team recipients, never a durable membership projection. */
export const listLiveTeamPeople = async (
  prisma: LiveTeamPeoplePrisma,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPerson[]> => (await listLiveTeamPeopleWithNames(prisma, input, deps))
  .map(({ userId }) => ({ userId }))
