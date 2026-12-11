import type { PrismaClient } from '@prisma/client'
import type { EntitySearchGenerator, GeneratorQuery, SearchHit, SearchViewer } from '@nessie/retrieval'
import { ensureUoaPrincipalReference } from '@nessie/runtime'
import {
  buildEntityPath, personDmKey, type SearchPassage, type TeamMemberRecord, type UoaSessionIdentity,
} from '@nessie/schemas'

import { hasNameQuery, matchNamedRows } from './name-search.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import {
  UoaRosterIdentityError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-roster.js'

/**
 * The selected team's people, read from the authority that holds them, and
 * finding a person among them (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5).
 */

const ROSTER_PAGE_SIZE = 100
const MAX_ROSTER_PAGES = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX = 300

/**
 * Every active member UnlikeOtherAI reports for one team, every page of it:
 * the same `/members` read the Members page relays. A team larger than fifty
 * pages, or a page cursor that repeats, is an incomplete answer and says so.
 */
export const listActiveTeamMembers = async (
  team: UoaRosterTeam,
  deps: UoaRosterDeps,
): Promise<TeamMemberRecord[]> => {
  const people: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < MAX_ROSTER_PAGES; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: ROSTER_PAGE_SIZE, ...(cursor ? { cursor } : {}) }
    const page = await listTeamMembers(team, query, deps)
    people.push(...page.items)
    if (!page.meta.hasMore) return people
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}

/** One person on the selected team's roster, as the roster's authority reports them now. */
export type RosterPerson = {
  /** The local principal: always for a local account, for a UOA member once Nessie references them. */
  userId: string | null
  uoaSub: string | null
  displayName: string | null
  email: string | null
  avatarUrl: string | null
  avatarAttachmentId: string | null
  role: string | null
  status: string | null
}

export type TeamRoster = { authority: 'local' | 'uoa'; people: RosterPerson[] }

export type TeamRosterOptions = {
  uoaIdentity?: UoaSessionIdentity
  rosterDeps?: UoaRosterDeps
  /**
   * The same `/members` read through an application's bounded cache (the
   * API's identity directory). Without it every call reads UOA again.
   */
  listUoaMembers?: (team: UoaRosterTeam, identity: UoaSessionIdentity) => Promise<TeamMemberRecord[]>
}

/**
 * The selected team's people now, from the one authority that holds them
 * (docs/standards/team-model.md). On an organisation no identity provider
 * binds, the install's own active local accounts in this team. On a bound
 * organisation, UnlikeOtherAI's active roster of exactly this team, read as the
 * asking person; Nessie keeps no copy of it, and a failed read is an error,
 * never a local answer. A team of another organisation is an empty roster.
 */
export const readTeamRoster = async (
  prisma: Pick<PrismaClient, 'team' | 'user'>,
  viewer: { organizationId: string; teamId: string },
  options: TeamRosterOptions = {},
): Promise<TeamRoster> => {
  const team = await prisma.team.findFirst({
    where: { id: viewer.teamId, project: { organizationId: viewer.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return { authority: 'local', people: [] }
  const externalOrgId = team.project.organization.externalOrgId
  if (!externalOrgId) {
    const users = await prisma.user.findMany({
      where: {
        uoaSub: null,
        organizationMembers: { some: { organizationId: viewer.organizationId, deactivatedAt: null } },
        teamMembers: { some: { teamId: viewer.teamId } },
      },
      select: { id: true, displayName: true, email: true, avatarUrl: true, avatarAttachmentId: true,
        organizationMembers: { where: { organizationId: viewer.organizationId }, select: { role: true }, take: 1 } },
    })
    return { authority: 'local', people: users.map((user) => ({
      userId: user.id, uoaSub: null, displayName: user.displayName, email: user.email, avatarUrl: user.avatarUrl,
      avatarAttachmentId: user.avatarAttachmentId, role: user.organizationMembers[0]?.role ?? null, status: null,
    })) }
  }
  const identity = options.uoaIdentity
  if (!team.externalTeamId || team.externalOrgId !== externalOrgId || !identity
    || identity.organizationId !== externalOrgId || identity.teamId !== team.externalTeamId) {
    throw new UoaRosterIdentityError('A current UnlikeOtherAI session for the selected team is required.')
  }
  const rosterTeam = { externalOrgId, externalTeamId: team.externalTeamId }
  const members = options.listUoaMembers
    ? await options.listUoaMembers(rosterTeam, identity)
    : await listActiveTeamMembers(rosterTeam,
      await withUoaRosterSubjectAssertion(rosterTeam, identity, options.rosterDeps ?? {}))
  const current = new Map<string, TeamMemberRecord>()
  for (const member of members) {
    // An incomplete identity, or one no longer active, is not offered.
    if (!member.orgRole || (member.status ?? 'ACTIVE') !== 'ACTIVE' || current.has(member.uoaSub)) continue
    current.set(member.uoaSub, member)
  }
  const local = current.size === 0 ? [] : await prisma.user.findMany({
    where: { uoaSub: { in: [...current.keys()] } },
    select: { id: true, uoaSub: true },
  })
  const ids = new Map(local.map((user) => [user.uoaSub, user.id]))
  return { authority: 'uoa', people: [...current.values()].map((member) => ({
    userId: ids.get(member.uoaSub) ?? null, uoaSub: member.uoaSub, displayName: member.displayName ?? null,
    email: member.email ?? null, avatarUrl: member.avatarImageUrl ?? null, avatarAttachmentId: null,
    role: member.teamRole ?? member.orgRole ?? null, status: member.status ?? null,
  })) }
}

/** One person found, with the id Nessie addresses them by. */
export type TeamPersonMatch = {
  person: RosterPerson & { userId: string }
  exact: boolean
  passage: SearchPassage | null
}

export type PersonSearchOptions = {
  /** The selected team's roster as this viewer may read it: `readTeamRoster`. */
  roster: (viewer: SearchViewer) => Promise<TeamRoster>
}

/**
 * The people of the viewer's selected team whose name or email the query
 * names, best first (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5).
 *
 * Admission is the roster itself: exactly the selected team's active people,
 * from the authority that holds them, so another team's people are never
 * read, on an install without an identity provider too. An exact id is a
 * person on that roster or nothing, whether it is missing, of another team or
 * deactivated. Somebody UnlikeOtherAI lists whom Nessie has never referenced
 * gets a principal reference here, as the people directory gives one, so every
 * hit has the id a message or a mention takes; no profile field is stored.
 */
export const searchTeamPeople = async (
  prisma: Pick<PrismaClient, 'user'>,
  viewer: SearchViewer,
  options: PersonSearchOptions,
  query: Pick<GeneratorQuery, 'text' | 'exactIds'>,
  take: number,
): Promise<TeamPersonMatch[]> => {
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (!hasNameQuery({ text: query.text, exactIds })) return []
  const roster = await options.roster(viewer)
  const matches = matchNamedRows(roster.people, { text: query.text, exactIds }, (person) => ({
    // A UOA member Nessie has not referenced yet has no id an exact reference could name.
    id: person.userId ?? `uoa:${person.uoaSub ?? ''}`,
    fields: [{ field: 'name', text: person.displayName }, { field: 'email', text: person.email }],
  }), take, 'any')
  const found: TeamPersonMatch[] = []
  for (const match of matches) {
    const { row: person } = match
    const userId = person.userId ?? (await ensureUoaPrincipalReference(prisma, person.uoaSub ?? '')).id
    found.push({ person: { ...person, userId }, exact: match.exact, passage: match.passage })
  }
  return found
}

/** The direct conversation the viewer already has with each person, by its key. */
const directRooms = async (
  prisma: Pick<PrismaClient, 'channel'>,
  viewer: SearchViewer,
  userIds: readonly string[],
): Promise<Map<string, string>> => {
  if (userIds.length === 0) return new Map()
  const keyOf = (userId: string) => personDmKey({
    organizationId: viewer.organizationId, teamId: viewer.teamId, userIds: [viewer.userId, userId],
  })
  const people = new Map(userIds.map((userId) => [keyOf(userId), userId]))
  const rooms = await prisma.channel.findMany({
    where: { organizationId: viewer.organizationId, type: 'dm', systemChannelType: null, deletedAt: null,
      archivedAt: null, dmKey: { in: [...people.keys()] }, members: { some: { userId: viewer.userId } } },
    select: { id: true, dmKey: true },
  })
  return new Map(rooms.flatMap((room) => {
    const userId = room.dmKey ? people.get(room.dmKey) : undefined
    return userId ? [[userId, room.id] as const] : []
  }))
}

/**
 * People in the shared search. On a bound organisation the roster is
 * UnlikeOtherAI's, so the kind runs as a remote authority under the request's
 * deadline: an outage there leaves people unsearched and says so, and never
 * holds up or fails the other kinds.
 */
export const createPersonSearchGenerator = (
  prisma: Pick<PrismaClient, 'channel' | 'user'>,
  options: PersonSearchOptions,
): EntitySearchGenerator<'person'> => ({
  kind: 'person',
  authority: 'remote',
  usesQueryVector: false,
  search: async ({ viewer, query, take }) => {
    const found = await searchTeamPeople(prisma, viewer, options, query, take)
    const rooms = await directRooms(prisma, viewer, found.map(({ person }) => person.userId))
    return {
      state: 'searched',
      hits: found.map(({ person, exact, passage }): SearchHit<'person'> => {
        const name = person.displayName?.trim()
        return {
          card: {
            ref: { kind: 'person', id: person.userId },
            title: (name || person.email || '').slice(0, TITLE_MAX),
            context: name && person.email ? person.email.slice(0, TITLE_MAX) : null,
            state: null,
            updatedAt: null,
            destination: buildEntityPath('person', {
              id: person.userId, directChannelId: rooms.get(person.userId) ?? null,
            }),
            visual: { type: 'person', avatarAttachmentId: person.avatarAttachmentId, avatarUrl: person.avatarUrl },
          },
          passage,
          exact,
          basis: null,
        }
      }),
    }
  },
})
