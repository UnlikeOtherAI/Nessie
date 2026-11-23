import type { NessieCalendarOwner, Prisma, PrismaClient } from '@prisma/client'
import {
  NESSIE_CALENDAR_MAX_PER_TEAM,
  type NessieCalendar,
  type NessieCalendarCreate,
  type NessieCalendarEvent,
  type NessieEventWrite,
} from '@nessie/schemas'

import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'
import { canModifyProject } from './resource-authority.js'

/**
 * Calendars kept in Nessie (docs/standards/nessie-calendars.md): a person's
 * own, the team's, or a project's. Every function here is called as one
 * person in their selected team, and the team is asked first, so nothing of
 * another team's is ever read or written.
 *
 * Who reads and who changes is the rule the owner already has:
 *
 * - **A person's** is read and changed by that person. Teammates see its
 *   events only through the team's week, as far as the person shows their
 *   calendar (`readTeamCalendarWeek`), never as a calendar here.
 * - **The team's** is read and changed by every member of the team.
 * - **A project's** is read by people who can open the project and changed by
 *   people who can change it (`canModifyProject`, the rule its boards use).
 *
 * The routes, the paired-agent tools and the agents' own tools all call these
 * functions, so there is one implementation of each rule.
 */

type Db = PrismaClient | Prisma.TransactionClient
export type NessieCalendarViewer = ProjectViewer

export type NessieCalendarRefusal = 'not_found' | 'forbidden' | 'exists' | 'limit' | 'invalid'

export class NessieCalendarError extends Error {
  constructor(readonly code: NessieCalendarRefusal, message: string) {
    super(message)
    this.name = 'NessieCalendarError'
  }
}

type CalendarRow = {
  id: string
  ownerKind: NessieCalendarOwner
  ownerUserId: string | null
  projectId: string | null
  name: string
}
const CALENDAR_FIELDS = { id: true, ownerKind: true, ownerUserId: true, projectId: true, name: true } as const

type EventRow = {
  id: string
  calendarId: string
  title: string
  startsAt: Date
  endsAt: Date
  allDay: boolean
  location: string | null
  notes: string | null
  away: boolean
  everyone: boolean
  attendeeUserIds: string[]
}
const EVENT_FIELDS = {
  id: true, calendarId: true, title: true, startsAt: true, endsAt: true, allDay: true, location: true, notes: true,
  away: true, everyone: true, attendeeUserIds: true,
} as const

const inTeam = (viewer: NessieCalendarViewer) => ({ organizationId: viewer.organizationId, teamId: viewer.teamId })

export const toNessieEvent = (row: EventRow): NessieCalendarEvent => ({
  id: row.id,
  calendarId: row.calendarId,
  title: row.title,
  start: row.startsAt.toISOString(),
  end: row.endsAt.toISOString(),
  allDay: row.allDay,
  ...(row.location ? { location: row.location } : {}),
  ...(row.notes ? { notes: row.notes } : {}),
  away: row.away,
  everyone: row.everyone,
  attendees: row.attendeeUserIds,
})

const canRead = (calendar: CalendarRow, viewer: NessieCalendarViewer, projects: ReadonlySet<string>): boolean =>
  calendar.ownerKind === 'team' ? true
    : calendar.ownerKind === 'project' ? calendar.projectId !== null && projects.has(calendar.projectId)
      : calendar.ownerUserId === viewer.userId

const canChange = async (db: Db, calendar: CalendarRow, viewer: NessieCalendarViewer): Promise<boolean> =>
  calendar.ownerKind === 'team' ? true
    : calendar.ownerKind === 'project'
      ? calendar.projectId !== null && await canModifyProject(db, viewer, calendar.projectId)
      : calendar.ownerUserId === viewer.userId

/**
 * The calendars this person may read in their team, team ones first, then
 * projects', then their own, each with its events in `range` when one is
 * given. `accessibleProjectIds` is the caller's own answer when it has one
 * (the week read does), so the two never disagree.
 */
export const listNessieCalendars = async (
  db: Db,
  viewer: NessieCalendarViewer,
  options: { range?: { from: Date; to: Date }; accessibleProjectIds?: readonly string[] } = {},
): Promise<NessieCalendar[]> => {
  const projects = new Set(options.accessibleProjectIds ?? await listAccessibleProjectIds(db, viewer))
  const rows = await db.nessieCalendar.findMany({
    where: inTeam(viewer),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: CALENDAR_FIELDS,
  })
  const readable = rows.filter((row) => canRead(row, viewer, projects))
  const events = options.range && readable.length > 0 ? await db.nessieCalendarEvent.findMany({
    where: {
      ...inTeam(viewer),
      calendarId: { in: readable.map((row) => row.id) },
      startsAt: { lt: options.range.to },
      endsAt: { gt: options.range.from },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: 1000,
    select: EVENT_FIELDS,
  }) : []
  const order: Record<NessieCalendarOwner, number> = { team: 0, project: 1, person: 2 }
  // Whoever can open a project can change it (`canModifyProject` asks the same question), so a
  // calendar that is read here is one its reader may change. A write asks again, live.
  const listed = readable.map((row) => ({
    id: row.id,
    kind: row.ownerKind,
    name: row.ownerKind === 'person' ? null : row.name,
    projectId: row.projectId,
    mine: row.ownerKind === 'person',
    canChange: true,
    events: events.filter((event) => event.calendarId === row.id).map(toNessieEvent),
  }))
  return listed.sort((left, right) => order[left.kind] - order[right.kind])
}

/** Create a calendar: the person's own (once), the team's, or one of a project they can change. */
export const createNessieCalendar = async (
  db: Db,
  viewer: NessieCalendarViewer,
  input: NessieCalendarCreate,
): Promise<{ id: string }> => {
  const base = { ...inTeam(viewer), createdByUserId: viewer.userId }
  if (input.kind === 'person') {
    const existing = await db.nessieCalendar.findFirst({
      where: { ...inTeam(viewer), ownerUserId: viewer.userId }, select: { id: true },
    })
    // Asking twice is the same calendar, not a second one.
    if (existing) return existing
    return db.nessieCalendar.create({
      data: { ...base, ownerKind: 'person', ownerUserId: viewer.userId, name: '' }, select: { id: true },
    })
  }
  const shared = await db.nessieCalendar.count({ where: { ...inTeam(viewer), ownerKind: { not: 'person' } } })
  if (shared >= NESSIE_CALENDAR_MAX_PER_TEAM) {
    throw new NessieCalendarError('limit', `A team keeps at most ${NESSIE_CALENDAR_MAX_PER_TEAM} calendars.`)
  }
  if (input.kind === 'project') {
    if (!await canModifyProject(db, viewer, input.projectId)) {
      throw new NessieCalendarError('forbidden', 'You cannot change that project, so you cannot add a calendar to it.')
    }
    return db.nessieCalendar.create({
      data: { ...base, ownerKind: 'project', projectId: input.projectId, name: input.name }, select: { id: true },
    })
  }
  return db.nessieCalendar.create({ data: { ...base, ownerKind: 'team', name: input.name }, select: { id: true } })
}

/** The calendar, when it is in this person's team and they may change it. */
const changeableCalendar = async (db: Db, viewer: NessieCalendarViewer, calendarId: string): Promise<CalendarRow> => {
  const calendar = await db.nessieCalendar.findFirst({
    where: { ...inTeam(viewer), id: calendarId }, select: CALENDAR_FIELDS,
  })
  // A calendar of another team, a person's own that is not theirs, and a project's whose project
  // they cannot open are all simply not there: whoever can read one of these can change it.
  if (!calendar || !await canChange(db, calendar, viewer)) {
    throw new NessieCalendarError('not_found', 'That calendar is not in this team.')
  }
  return calendar
}

export const renameNessieCalendar = async (
  db: Db, viewer: NessieCalendarViewer, calendarId: string, name: string,
): Promise<void> => {
  const calendar = await changeableCalendar(db, viewer, calendarId)
  if (calendar.ownerKind === 'person') {
    throw new NessieCalendarError('invalid', 'Your own calendar has no name to change.')
  }
  await db.nessieCalendar.update({ where: { id: calendar.id }, data: { name } })
}

/** Remove a calendar and every event on it. There is no way back, so the page asks first. */
export const removeNessieCalendar = async (db: Db, viewer: NessieCalendarViewer, calendarId: string): Promise<void> => {
  const calendar = await changeableCalendar(db, viewer, calendarId)
  await db.nessieCalendar.delete({ where: { id: calendar.id } })
}

/**
 * The people an event names, each once. Who is in the team is the roster's to
 * say when the week is read (the sign-in provider's, where there is one), so
 * an id that is not a member's takes nobody's time and shows nowhere.
 */
const attendeesOf = (attendees: readonly string[]): string[] => [...new Set(attendees.map((id) => id.toLowerCase()))]

const eventData = (input: NessieEventWrite, attendees: string[]) => ({
  title: input.title,
  startsAt: new Date(input.start),
  endsAt: new Date(input.end),
  allDay: input.allDay,
  location: input.location || null,
  notes: input.notes || null,
  away: input.away,
  everyone: input.everyone,
  // The whole team is named by the flag, so people who join later are named too.
  attendeeUserIds: input.everyone ? [] : attendees,
})

export const createNessieEvent = async (
  db: Db, viewer: NessieCalendarViewer, calendarId: string, input: NessieEventWrite,
): Promise<NessieCalendarEvent> => {
  const calendar = await changeableCalendar(db, viewer, calendarId)
  // A person's own calendar is their own time: its events name them and nobody else.
  const personal = calendar.ownerKind === 'person'
  const attendees = personal ? [] : attendeesOf(input.attendees)
  const row = await db.nessieCalendarEvent.create({
    data: {
      ...inTeam(viewer), calendarId: calendar.id, createdByUserId: viewer.userId,
      ...eventData(personal ? { ...input, everyone: false } : input, attendees),
    },
    select: EVENT_FIELDS,
  })
  return toNessieEvent(row)
}

/** The event with its calendar, when both are in this person's team and they may change the calendar. */
const changeableEvent = async (db: Db, viewer: NessieCalendarViewer, eventId: string) => {
  const event = await db.nessieCalendarEvent.findFirst({
    where: { ...inTeam(viewer), id: eventId }, select: { id: true, calendarId: true },
  })
  if (!event) throw new NessieCalendarError('not_found', 'That event is not in this team.')
  return { event, calendar: await changeableCalendar(db, viewer, event.calendarId) }
}

export const updateNessieEvent = async (
  db: Db, viewer: NessieCalendarViewer, eventId: string, input: NessieEventWrite,
): Promise<NessieCalendarEvent> => {
  const { event, calendar } = await changeableEvent(db, viewer, eventId)
  const personal = calendar.ownerKind === 'person'
  const attendees = personal ? [] : attendeesOf(input.attendees)
  const row = await db.nessieCalendarEvent.update({
    where: { id: event.id },
    data: eventData(personal ? { ...input, everyone: false } : input, attendees),
    select: EVENT_FIELDS,
  })
  return toNessieEvent(row)
}

export const removeNessieEvent = async (db: Db, viewer: NessieCalendarViewer, eventId: string): Promise<void> => {
  const { event } = await changeableEvent(db, viewer, eventId)
  await db.nessieCalendarEvent.delete({ where: { id: event.id } })
}

const TEAM_EVENTS_PAGE = 2000

type TeamNessieEvent = EventRow & { calendar: Pick<CalendarRow, 'ownerKind' | 'ownerUserId' | 'projectId'> }

/**
 * Every Nessie event of the team in a range, with what kind of calendar it is
 * on and whose. For the team's week alone, which then decides what each reader
 * may see of each one; never handed to a caller as it is. It reads the range
 * whole, a page at a time: free time is worked out from it, so a missing event
 * would be offered as free.
 */
export const readTeamNessieEvents = async (
  db: Db,
  input: { organizationId: string; teamId: string; from: Date; to: Date },
): Promise<TeamNessieEvent[]> => {
  const read: TeamNessieEvent[] = []
  let after: string | undefined
  for (;;) {
    const page = await db.nessieCalendarEvent.findMany({
      where: {
        organizationId: input.organizationId, teamId: input.teamId,
        startsAt: { lt: input.to }, endsAt: { gt: input.from },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: TEAM_EVENTS_PAGE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { ...EVENT_FIELDS, calendar: { select: { ownerKind: true, ownerUserId: true, projectId: true } } },
    })
    read.push(...page)
    if (page.length < TEAM_EVENTS_PAGE) return read
    after = page[page.length - 1]!.id
  }
}

/** The people of the team who keep a personal calendar in Nessie. */
export const readNessieCalendarOwners = async (
  db: Db,
  input: { organizationId: string; teamId: string; userIds: readonly string[] },
): Promise<Set<string>> => {
  const rows = await db.nessieCalendar.findMany({
    where: {
      organizationId: input.organizationId, teamId: input.teamId, ownerKind: 'person',
      ownerUserId: { in: [...input.userIds] },
    },
    select: { ownerUserId: true },
  })
  return new Set(rows.flatMap((row) => (row.ownerUserId ? [row.ownerUserId] : [])))
}
