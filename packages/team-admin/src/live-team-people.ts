import { ensureUoaPrincipalReference } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { isAdminRole, type TeamMemberRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import {
  UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps,
} from './uoa-org-roster.js'

export type LiveTeamPerson = { userId: string }

type TeamPeopleInput = { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity }

/**
 * The selected team's current roster, as the people who hold it: on an
 * unbound install the install's own rows, on a bound organisation every page
 * of the sign-in provider's answer, relayed with the given subject's
 * assertion. Null when the team is not this organisation's. Never a durable
 * membership projection: each call reads it again.
 */
const readLiveTeamRoster = async (
  prisma: PrismaClient,
  input: TeamPeopleInput,
  deps: UoaRosterDeps,
  forTickets = false,
): Promise<
  | { kind: 'local'; people: Array<{ userId: string; organizationRole: string | null; displayName: string | null }> }
  | { kind: 'uoa'; people: Array<TeamMemberRecord & { localUserId: string }> }
  | null
> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return null
  const externalOrgId = team.project.organization.externalOrgId
  if (!externalOrgId) {
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { ...(forTickets ? { uoaSub: null } : {}), organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } },
      select: { user: { select: { id: true, displayName: true, organizationMembers: {
        where: { organizationId: input.organizationId, deactivatedAt: null }, select: { role: true },
      } } } },
    })
    return { kind: 'local', people: members.map((member) => ({
      userId: member.user.id, displayName: member.user.displayName,
      organizationRole: member.user.organizationMembers[0]?.role ?? null,
    })) }
  }
  if (!team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has no UnlikeOtherAI roster binding.')
  }
  if (forTickets && (team.externalOrgId !== externalOrgId || input.uoaIdentity?.teamId !== team.externalTeamId)) {
    throw new UoaRosterIdentityError('The session does not match the selected team.')
  }
  const rosterTeam = { externalOrgId, externalTeamId: team.externalTeamId }
  const subjectDeps = await withUoaRosterSubjectAssertion(rosterTeam, input.uoaIdentity, deps)
  const people: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }
    const page = await listTeamMembers(rosterTeam, query, subjectDeps)
    people.push(...page.items)
    if (!page.meta.hasMore) {
      const local = await prisma.user.findMany({
        where: { uoaSub: { in: people.map((person) => person.uoaSub) } },
        select: { id: true, uoaSub: true },
      })
      const ids = new Map(local.map((person) => [person.uoaSub, person.id]))
      if (forTickets) {
        for (const person of people) {
          if (!person.orgRole || (person.status ?? 'ACTIVE') !== 'ACTIVE' || ids.has(person.uoaSub)) continue
          const reference = await ensureUoaPrincipalReference(prisma, person.uoaSub)
          ids.set(person.uoaSub, reference.id)
        }
      }
      return { kind: 'uoa', people: people.flatMap((person) => {
        const localUserId = ids.get(person.uoaSub)
        return localUserId ? [{ ...person, localUserId }] : []
      }) }
    }
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}

/** Ticket commands and the assistant's picker use the same current people. */
export const listTicketRecipients = async (
  prisma: PrismaClient, input: TeamPeopleInput, deps?: UoaRosterDeps,
): Promise<Array<{ id: string; displayName: string | null }>> => {
  const roster = await readLiveTeamRoster(prisma, input, deps ?? {}, true)
  if (!roster) return []
  if (roster.kind === 'local') return roster.people.map(({ userId, displayName }) => ({ id: userId, displayName }))
  return roster.people.filter(person => person.orgRole && (person.status ?? 'ACTIVE') === 'ACTIVE')
    .map(person => ({ id: person.localUserId, displayName: person.displayName ?? null }))
}

/** Current exact-team recipients, never a durable membership projection. */
export const listLiveTeamPeople = async (
  prisma: PrismaClient,
  input: TeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPerson[]> => {
  const roster = await readLiveTeamRoster(prisma, input, deps)
  if (!roster) return []
  return roster.kind === 'local'
    ? roster.people.map((person) => ({ userId: person.userId }))
    : roster.people.map((person) => ({ userId: person.localUserId }))
}

/**
 * The team's admins now: an owner or admin of the organisation who is in the
 * team on an unbound install; on a bound organisation, whoever the provider's
 * roster names an admin of the team or of the organisation. The same rule the
 * supervisors' read admits a reader by (`isAdminActor` on admitted roles).
 */
export const listLiveTeamAdministrators = async (
  prisma: PrismaClient,
  input: TeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPerson[]> => {
  const roster = await readLiveTeamRoster(prisma, input, deps)
  if (!roster) return []
  return roster.kind === 'local'
    ? roster.people.filter((person) => isAdminRole(person.organizationRole))
      .map((person) => ({ userId: person.userId }))
    : roster.people.filter((person) => (person.status ?? 'ACTIVE') === 'ACTIVE'
      && (isAdminRole(person.teamRole) || isAdminRole(person.orgRole)))
      .map((person) => ({ userId: person.localUserId }))
}
