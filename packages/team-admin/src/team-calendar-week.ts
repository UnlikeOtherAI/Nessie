import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CalendarVisibility, PersonColour, TeamCalendarItem,
  TeamCalendarOwnConnection, TeamCalendarPerson, TeamCalendarTimeOff, TeamCalendarWeek, WorkingHours } from '@nessie/schemas'
import type { EncryptionKeyRingInput, UoaAssuranceResolver } from '@nessie/runtime'
import {
  CALENDAR_PROVIDERS,
  calendarCapabilityUsable,
  noteCalendarFailure,
  readConnectionCalendarRange,
  type CalendarProvider,
  type ConnectedCalendarEvent,
} from './calendar-connections.js'
import { readCalendarVisibilities } from './calendar-visibility.js'
import { readTimeOff, readWorkingHours } from './person-availability.js'
import { readPersonColours } from './person-settings.js'
import { linkSharedMeetings, shownEvents, type ShownEvent } from './team-calendar-events.js'
import { readNessieWeek } from './team-calendar-nessie.js'
import { loadCommsSyncCredential } from './comms-credential-coordinator.js'
import { projectTaskVisibilityWhere, type ProjectTaskVisibility } from './task-access.js'
import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot } from './team-membership-snapshot.js'

/**
 * The selected team's week: each member's connected calendar as far as that
 * member shows it, and the team's dated tickets the reader can see. This is a
 * path by which one person's connected data reaches another, so it is narrow
 * by construction (docs/standards/team-calendar.md):
 *
 * - The owner's stored choice is the only authority, read from the personal
 *   level alone; nothing an administrator sets can widen it.
 * - It fails closed: a choice that does not parse shows nothing, and a
 *   calendar that cannot be read is `unavailable`, never an empty week.
 * - Nothing is stored. Every answer is read now, with the member's own
 *   connection in this team, so a changed choice applies on the next read.
 * - It never leaves the selected team: members are the team's current roster,
 *   connections are the ones connected in this team.
 * - A person's working hours and time off are theirs to tell the team, so
 *   they are shown whatever the person shows of their calendar.
 *
 * One read for every reader: `GET /api/v1/comms/calendar/team-week` (the Calendar
 * page) and `calendar_events_list` with `scope: 'team'` (an agent reading for
 * the person who asked) both call it as that person, so an agent never sees
 * more of anyone's week than the person would on the page.
 */

type CalendarFetch = Parameters<typeof readConnectionCalendarRange>[0]

export type TeamCalendarWeekDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  fetch: CalendarFetch
  assuranceResolver?: UoaAssuranceResolver
  taskVisibility: ProjectTaskVisibility
  onReadFailure?: (input: { connectionId: string; provider: CalendarProvider; error: unknown }) => void
}

export class TeamCalendarAccessError extends Error {
  constructor(readonly status: 'denied' | 'unavailable') {
    super(status === 'denied' ? 'You are not in this team.' : 'The team could not be checked. Try again shortly.')
    this.name = 'TeamCalendarAccessError'
  }
}

type TeamPerson = { userId: string; displayName: string | null }

/** The team's current people: UOA's roster on a bound organisation, the local one otherwise. */
const currentTeamPeople = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  scope: { organizationId: string; teamId: string },
  resolver?: UoaAssuranceResolver,
): Promise<TeamPerson[]> => {
  const organization = await prisma.organization.findUnique({
    where: { id: scope.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new TeamCalendarAccessError('denied')
  if (organization.externalOrgId) {
    try {
      const snapshot = await prepareTeamMembershipSnapshot(prisma, actorContext, resolver)
      const members = await consumeTeamMembershipSnapshot(prisma, snapshot, scope)
      // The calendar is the whole team's; a guest is in only their projects.
      return members.filter((member) => !member.guest)
        .map((member) => ({ userId: member.userId, displayName: member.displayName ?? null }))
    } catch (error) {
      const status = (error as { status?: unknown }).status
      if (status === 'denied' || status === 'unavailable') throw new TeamCalendarAccessError(status)
      throw error
    }
  }
  const rows = await prisma.teamMember.findMany({
    where: {
      teamId: scope.teamId,
      user: { organizationMembers: { some: { organizationId: scope.organizationId, deactivatedAt: null } } },
    },
    orderBy: { createdAt: 'asc' },
    select: { userId: true, user: { select: { displayName: true } } },
  })
  const people = new Map(rows.map((row) => [row.userId, { userId: row.userId, displayName: row.user.displayName }]))
  return [...people.values()]
}

type ConnectionRow = {
  id: string
  provider: string
  ownerUserId: string
  status: string
  externalUserId: string
  grantedScopes: import('@prisma/client').Prisma.JsonValue
  disabledCapabilities: import('@prisma/client').Prisma.JsonValue
}

type ReadOutcome = { state: 'connected'; events: ConnectedCalendarEvent[] } | { state: 'unavailable' }

const readOne = async (
  deps: TeamCalendarWeekDeps,
  row: ConnectionRow,
  range: { timeMin: string; timeMax: string },
): Promise<ReadOutcome> => {
  const provider = row.provider as CalendarProvider
  try {
    const credential = await loadCommsSyncCredential(deps.prisma, {
      connectionId: row.id, encryptionSecret: deps.encryptionKeyRing,
    })
    return {
      state: 'connected',
      events: await readConnectionCalendarRange(deps.fetch, {
        provider, credential: credential.credential, externalUserId: row.externalUserId,
      }, range),
    }
  } catch (error) {
    deps.onReadFailure?.({ connectionId: row.id, provider, error })
    // A refusal that names a remedy is the owner's to hear about, once.
    await noteCalendarFailure(deps.prisma, row.id, error)
      .catch((noted: unknown) => deps.onReadFailure?.({ connectionId: row.id, provider, error: noted }))
    return { state: 'unavailable' }
  }
}

const ownConnection = (row: ConnectionRow, outcome: ReadOutcome | undefined): TeamCalendarOwnConnection => ({
  id: row.id,
  provider: row.provider as CalendarProvider,
  account: row.externalUserId,
  state: row.status === 'needs_reauthorization' ? 'needs_reauthorization'
    : !calendarCapabilityUsable(row, 'calendar.read') ? 'needs_permission'
      : outcome?.state === 'connected' ? 'connected' : 'unavailable',
})

const readPerson = async (
  deps: TeamCalendarWeekDeps,
  input: { person: TeamPerson; self: boolean; sharing: CalendarVisibility; colour: PersonColour | null;
    workingHours: WorkingHours | null; timeOff: TeamCalendarTimeOff[];
    /** The person's own events kept in Nessie; null when they keep no calendar there. */
    nessie: ConnectedCalendarEvent[] | null
    rows: ConnectionRow[]; range: { timeMin: string; timeMax: string } },
): Promise<{ row: TeamCalendarPerson; shown: ShownEvent[] }> => {
  const { person, self, sharing, colour, workingHours, timeOff, nessie, rows, range } = input
  // The colour, the hours and the time off are the person's own to tell the
  // team, shown with their name whatever they show of their calendar
  // (docs/standards/person-settings.md).
  const base = { userId: person.userId, displayName: person.displayName, self, sharing, colour, workingHours, timeOff }
  // Nothing shown is nothing read: the provider is not even asked.
  if (!self && sharing === 'nothing') return { row: { ...base, calendar: 'hidden', events: [] }, shown: [] }
  const readable = rows.filter((row) => row.status === 'active' && calendarCapabilityUsable(row, 'calendar.read'))
  const outcomes = new Map(await Promise.all(readable.map(async (row) =>
    [row.id, await readOne(deps, row, range)] as const)))
  const connections = self ? rows.map((row) => ownConnection(row, outcomes.get(row.id))) : undefined
  const withOwn = (value: TeamCalendarPerson, shown: ShownEvent[] = []) =>
    ({ row: connections ? { ...value, connections } : value, shown })

  // `nothing` returned above, so a teammate's choice here is one of the three that show something.
  const mode = self ? 'own' : sharing === 'nothing' ? 'busy' : sharing
  if (readable.length === 0) {
    // A calendar that needs signing in again cannot be read: say so, never "no calendar".
    const calendarRows = rows.filter((row) => calendarCapabilityUsable(row, 'calendar.read'))
    // A calendar kept in Nessie is a calendar: with no provider calendar beside it, the person's time is known.
    if (calendarRows.length === 0 && nessie) {
      return withOwn({ ...base, calendar: 'connected', events: [] }, shownEvents(nessie, mode))
    }
    const calendar = calendarRows.length > 0 ? 'unavailable'
      // The missing permission is the owner's to fix; a teammate learns only that nothing is connected.
      : self && rows.length > 0 ? 'needs_permission' : 'not_connected'
    return withOwn({ ...base, calendar, events: [] })
  }
  // One calendar that could not be read makes the whole week unknown: a
  // partial week would show its gaps as free time.
  const results = [...outcomes.values()]
  if (results.some((outcome) => outcome.state !== 'connected')) {
    return withOwn({ ...base, calendar: 'unavailable', events: [] })
  }
  const events = [
    ...results.flatMap((outcome) => (outcome.state === 'connected' ? outcome.events : [])),
    ...(nessie ?? []),
  ]
  // The events are filled in once every person is read: one meeting is on several people's rows.
  return withOwn({ ...base, calendar: 'connected', events: [] }, shownEvents(events, mode))
}

export const readTeamCalendarWeek = async (
  deps: TeamCalendarWeekDeps,
  input: {
    actorContext: AuthorizedActionContext; teamId: string; from: string; to: string
    /** Read only these people's calendars; absent or null reads everyone's. */
    people?: readonly string[] | null
  },
): Promise<TeamCalendarWeek> => {
  const organizationId = input.actorContext.tenant.organizationId
  const viewerId = input.actorContext.actor.actorId
  const scope = { organizationId, teamId: input.teamId }
  const people = await currentTeamPeople(deps.prisma, input.actorContext, scope, deps.assuranceResolver)
  if (!people.some((person) => person.userId === viewerId)) throw new TeamCalendarAccessError('denied')
  // A name outside the roster selects nobody: the filter narrows the team, it never reaches past it.
  const named = input.people ? new Set(input.people) : null
  const selected = named ? people.filter((person) => named.has(person.userId)) : people
  const userIds = selected.map((person) => person.userId)

  const range = { timeMin: new Date(input.from).toISOString(), timeMax: new Date(input.to).toISOString() }
  const [rows, visibilities, colours, workingHours, timeOff, nessie] = await Promise.all([
    deps.prisma.commsConnection.findMany({
      where: {
        organizationId, teamId: input.teamId, ownerUserId: { in: userIds },
        provider: { in: [...CALENDAR_PROVIDERS] }, status: { not: 'disconnected' },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, provider: true, ownerUserId: true, status: true, externalUserId: true,
        grantedScopes: true, disabledCapabilities: true },
    }),
    readCalendarVisibilities(deps.prisma, { organizationId, userIds }),
    // Everybody's colour: the roster names the whole team, whoever is read.
    readPersonColours(deps.prisma, { organizationId, userIds: people.map((person) => person.userId) }),
    readWorkingHours(deps.prisma, { organizationId, teamId: input.teamId, userIds }),
    readTimeOff(deps.prisma, { organizationId, userIds, from: new Date(range.timeMin), to: new Date(range.timeMax) }),
    // Calendars kept in Nessie: each person's own, and the team's and projects' as far as the reader may read them.
    readNessieWeek(deps.prisma, {
      organizationId, teamId: input.teamId, viewerId, userIds,
      from: new Date(range.timeMin), to: new Date(range.timeMax),
      accessibleProjectIds: deps.taskVisibility.accessibleProjectIds,
    }),
  ])
  const readerFirst = (list: readonly TeamPerson[]): TeamPerson[] => [...list].sort((left, right) =>
    Number(right.userId === viewerId) - Number(left.userId === viewerId))
  const own = await Promise.all(readerFirst(selected).map((person) => readPerson(deps, {
    person,
    self: person.userId === viewerId,
    // Missing from the map cannot happen for a listed person; if it ever did, nothing is shown.
    sharing: visibilities.get(person.userId) ?? 'nothing',
    colour: colours.get(person.userId) ?? null,
    workingHours: workingHours.get(person.userId) ?? null,
    // The id names a stretch in its owner's list, so only its owner is given it.
    timeOff: (timeOff.get(person.userId) ?? []).map((entry) => ({
      ...(person.userId === viewerId ? { id: entry.id } : {}), start: entry.start, end: entry.end,
    })),
    nessie: nessie.personal(person.userId),
    rows: rows.filter((row) => row.ownerUserId === person.userId),
    range,
  })))
  // An event on the team's or a project's calendar takes time from the people it names.
  const read = nessie.withShared(own)
  const linked = linkSharedMeetings(read.map((entry) => entry.shown))
  const result = read.map((entry, index) => ({ ...entry.row, events: linked[index] ?? [] }))

  const tasks = await deps.prisma.task.findMany({
    where: {
      AND: [
        projectTaskVisibilityWhere(deps.taskVisibility),
        { organizationId, archivedAt: null, status: { not: 'cancelled' },
          dueDate: { gte: new Date(range.timeMin), lt: new Date(range.timeMax) } },
      ],
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    take: 500,
    select: { id: true, title: true, dueDate: true, assigneeUserId: true, status: true, projectId: true },
  })
  const items: TeamCalendarItem[] = tasks.flatMap((task) => task.dueDate ? [{
    id: task.id,
    title: task.title ?? '',
    due: task.dueDate.toISOString(),
    assigneeUserId: task.assigneeUserId,
    done: task.status === 'done',
    projectId: task.projectId,
  }] : [])

  const roster = readerFirst(people).map((person) => ({
    userId: person.userId, displayName: person.displayName, self: person.userId === viewerId,
    colour: colours.get(person.userId) ?? null,
  }))
  return { from: range.timeMin, to: range.timeMax, roster, people: result, items, calendars: nessie.calendars }
}
