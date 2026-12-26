import {
  checkedAgainst, markRepeatedChecks, openPlaces, parseCalendarRecordKey, scheduleChecks,
  type AuthorizedActionContext, type CalendarLinked, type CalendarLinkedQuery, type NessieEventDetail,
} from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

import {
  inViewerTeam, NESSIE_CALENDAR_FIELDS, NessieCalendarError, readerMayChange,
  type NessieCalendarDb, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { NESSIE_EVENT_FIELDS, presentNessieEvents, readAllNessieEvents, type NessieEventRow } from './nessie-calendar-present.js'
import { readCalendarResources } from './nessie-calendar-resources.js'
import { readableCalendars } from './nessie-calendars.js'
import { readSchedulePeople, readTravelTimes, type CalendarScheduleDeps } from './nessie-calendar-schedule.js'
import { listAccessibleProjectIds } from './project-structure.js'
import { projectTaskVisibilityWhere } from './task-access.js'

/**
 * One event whole, and what is planned for one thing
 * (docs/standards/nessie-calendars.md → "What an event is linked to"). An
 * event is there for whoever may read its calendar, and for anybody it names;
 * a draft only for whoever may change it.
 */

type Input = { actorContext: AuthorizedActionContext; viewer: NessieCalendarViewer }

const DAY_MS = 24 * 60 * 60 * 1000

const names = (row: Pick<NessieEventRow, 'everyone' | 'attendeeUserIds'>, viewer: NessieCalendarViewer): boolean =>
  row.everyone || row.attendeeUserIds.includes(viewer.userId)

/** Where it stands in its series, counted over the days this reader can open. */
const seriesOf = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, row: NessieEventRow,
  may: { read: boolean; change: boolean },
): Promise<NessieEventDetail['series']> => {
  if (!row.seriesId) return null
  const all = await db.nessieCalendarEvent.findMany({
    where: {
      ...inViewerTeam(viewer), seriesId: row.seriesId, ...(may.change ? {} : { draft: false }),
      ...(may.read ? {} : { OR: [{ everyone: true }, { attendeeUserIds: { has: viewer.userId } }] }),
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], select: { id: true, startsAt: true },
  })
  const at = all.findIndex((entry) => entry.id === row.id)
  if (at < 0 || all.length < 2) return null
  return {
    count: all.length, position: at + 1, previousId: all[at - 1]?.id ?? null, nextId: all[at + 1]?.id ?? null,
    lastStart: all[all.length - 1]!.startsAt.toISOString(),
  }
}

export const readNessieEventDetail = async (
  deps: CalendarScheduleDeps, input: Input, eventId: string,
): Promise<NessieEventDetail> => {
  const { viewer } = input
  const db = deps.prisma
  const missing = () => new NessieCalendarError('not_found', 'That event is not in this team.')
  const row = await db.nessieCalendarEvent.findFirst({
    where: { ...inViewerTeam(viewer), id: eventId }, select: NESSIE_EVENT_FIELDS,
  })
  if (!row) throw missing()
  const projects = await listAccessibleProjectIds(db, viewer)
  const [calendar, open] = await Promise.all([
    db.nessieCalendar.findUnique({ where: { id: row.calendarId }, select: NESSIE_CALENDAR_FIELDS }),
    readableCalendars(db, viewer, projects),
  ])
  if (!calendar) throw missing()
  const readable = open.some((entry) => entry.id === calendar.id)
  const canChange = readable && readerMayChange(calendar, viewer)
  const shared = open.filter((entry) => entry.ownerKind !== 'person')
  const changeable = shared.filter((entry) => readerMayChange(entry, viewer))
  if (row.draft ? !canChange : !readable && !names(row, viewer)) throw missing()

  // A day either side: enough for rest, clashes and the journeys between.
  const range = { from: new Date(row.startsAt.getTime() - DAY_MS), to: new Date(row.endsAt.getTime() + DAY_MS) }
  const [people, resources, travel, series, around, family] = await Promise.all([
    readSchedulePeople(deps, { ...input, ...range }),
    readCalendarResources(db, viewer),
    readTravelTimes(db, viewer),
    seriesOf(db, viewer, row, { read: readable, change: canChange }),
    calendar.ownerKind === 'person' ? [] : readAllNessieEvents(db, {
      ...inViewerTeam(viewer), startsAt: { lt: range.to }, endsAt: { gt: range.from },
      // What the reader cannot read is not hinted at, not even by a clash: of a calendar they
      // cannot open they get this event and the others that name them.
      OR: [
        { id: row.id },
        { calendarId: { in: shared.map((entry) => entry.id) }, draft: false },
        { calendarId: { in: changeable.map((entry) => entry.id) }, draft: true },
        { draft: false, calendar: { ownerKind: 'project' },
          OR: [{ everyone: true }, { attendeeUserIds: { has: viewer.userId } }] },
      ],
    }),
    db.nessieCalendarEvent.findMany({
      where: { ...inViewerTeam(viewer), OR: [{ shiftId: row.id }, ...(row.shiftId ? [{ id: row.shiftId }] : [])] },
      orderBy: { startsAt: 'asc' }, select: NESSIE_EVENT_FIELDS,
    }),
  ])
  const [event, ...rest] = await presentNessieEvents(db, viewer, [row, ...family], projects)
  const shift = rest.find((entry) => entry.id === row.shiftId) ?? null
  const personal = calendar.ownerKind === 'person'
  const involved = new Set([
    ...(personal && calendar.ownerUserId ? [calendar.ownerUserId] : []),
    ...(row.everyone ? people.map((person) => person.userId) : row.attendeeUserIds),
    ...(row.leadUserId ? [row.leadUserId] : []), row.createdByUserId,
    ...(row.updatedByUserId ? [row.updatedByUserId] : []),
    ...family.flatMap((entry) => (entry.leadUserId ? [entry.leadUserId] : [])),
  ])
  const placeIds = new Set([row, ...family].flatMap((entry) => [entry.placeId, entry.fromPlaceId]))
  const nearby = await presentNessieEvents(db, viewer, around, projects)
  const checks = markRepeatedChecks(scheduleChecks({ events: nearby, people, bookables: resources.bookables, travel })
    .filter((check) => check.eventId === row.id), nearby)
  const wantsAnswer = row.kind === 'shift' || (row.kind === 'journey' && !row.shiftId)
  return {
    event: event!,
    calendar: {
      id: calendar.id, kind: calendar.ownerKind, name: personal || !calendar.name || !readable ? null : calendar.name,
      projectId: readable ? calendar.projectId : null, mine: personal, schedule: calendar.schedule, readable,
    },
    canChange,
    canAnswer: wantsAnswer && !row.draft && names(row, viewer),
    canTake: row.kind === 'shift' && !row.draft && readable && !personal && !names(row, viewer)
      && row.endsAt > new Date() && openPlaces(event!) > 0,
    people: people.filter((person) => involved.has(person.userId))
      .map(({ userId, displayName, colour }) => ({ userId, displayName, colour })),
    places: resources.places.filter((place) => placeIds.has(place.id)),
    bookables: resources.bookables.filter((bookable) => row.bookableIds.includes(bookable.id)),
    journeys: rest.filter((entry) => entry.shiftId === row.id),
    shift,
    series,
    checks,
    against: checkedAgainst(checks, nearby),
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedByUserId: row.updatedByUserId,
    updatedAt: row.updatedAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
  }
}

/** The thing asked about, as a filter; null when the reader may not open it. */
const linkWhere = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, query: CalendarLinkedQuery, projects: readonly string[],
): Promise<Prisma.NessieCalendarEventWhereInput | null> => {
  if (query.project) return projects.includes(query.project) ? { projectId: query.project } : null
  if (query.task) {
    const task = await db.task.findFirst({ where: { AND: [
      projectTaskVisibilityWhere({
        accessibleProjectIds: [...projects], actorUserId: viewer.userId, teamId: viewer.teamId,
      }),
      { id: query.task, organizationId: viewer.organizationId },
    ] }, select: { id: true } })
    return task ? { taskId: query.task } : null
  }
  if (query.record) return parseCalendarRecordKey(query.record) ? { clientKey: query.record } : null
  if (query.place) return { OR: [{ placeId: query.place }, { fromPlaceId: query.place }] }
  if (query.crew) return { crewId: query.crew }
  if (query.bookable) return { bookableIds: { has: query.bookable } }
  // What somebody put on their own calendar is theirs too; only they are answered it, being the only reader of it.
  return { OR: [
    { everyone: true }, { attendeeUserIds: { has: query.person! } },
    { calendar: { ownerKind: 'person', ownerUserId: query.person! } },
  ] }
}

/**
 * What is planned for a project, a ticket, a customer, a place, a crew, a
 * vehicle or a person: ahead, soonest first, or past, latest first. A shift's
 * journeys are left to the shift, which names them.
 */
export const listLinkedNessieEvents = async (
  deps: CalendarScheduleDeps, input: Input, query: CalendarLinkedQuery, now: Date = new Date(),
): Promise<CalendarLinked> => {
  const { viewer } = input
  const db = deps.prisma
  const projects = await listAccessibleProjectIds(db, viewer)
  const about = await linkWhere(db, viewer, query, projects)
  if (!about) throw new NessieCalendarError('not_found', 'That is not in this team.')
  const readable = await readableCalendars(db, viewer, projects)
  const changeable = readable.filter((row) => readerMayChange(row, viewer)).map((row) => row.id)
  const ahead = query.when === 'ahead'
  const rows = await db.nessieCalendarEvent.findMany({
    where: {
      ...inViewerTeam(viewer), shiftId: null,
      endsAt: ahead ? { gt: now } : { lte: now },
      AND: [about, { OR: [
        { calendarId: { in: readable.map((row) => row.id) }, draft: false },
        { calendarId: { in: changeable }, draft: true },
        { draft: false, calendar: { ownerKind: { not: 'person' } },
          OR: [{ everyone: true }, { attendeeUserIds: { has: viewer.userId } }] },
      ] }],
    },
    orderBy: ahead ? [{ startsAt: 'asc' }, { id: 'asc' }] : [{ startsAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: NESSIE_EVENT_FIELDS,
  })
  const page = rows.slice(0, query.limit)
  const involved = new Set(page.flatMap((row) => row.attendeeUserIds))
  const people = involved.size === 0 ? []
    : await readSchedulePeople(deps, { ...input, from: now, to: new Date(now.getTime() + 1) })
  return {
    events: await presentNessieEvents(db, viewer, page, projects),
    people: people.filter((person) => involved.has(person.userId))
      .map(({ userId, displayName, colour }) => ({ userId, displayName, colour })),
    nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
  }
}
