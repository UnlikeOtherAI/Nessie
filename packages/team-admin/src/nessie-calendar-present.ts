import type { Prisma } from '@prisma/client'
import {
  CalendarRepeatSchema, parseCalendarRecordKey, parsePersonColour,
  type CalendarRepeat, type NessieCalendarEvent, type NessieEventPlace,
} from '@nessie/schemas'

import type { NessieCalendarDb, NessieCalendarViewer } from './nessie-calendar-access.js'
import { projectTaskVisibilityWhere } from './task-access.js'

/**
 * An event as it is stored, and as one reader sees it
 * (docs/standards/nessie-calendars.md → "What an event is linked to"). A link
 * never widens access: a project or a ticket is named only to a reader who can
 * open it, and left out otherwise.
 */

const PLACE_FIELDS = { select: { id: true, name: true, address: true } } as const

export const NESSIE_EVENT_FIELDS = {
  id: true, calendarId: true, kind: true, draft: true, title: true, startsAt: true, endsAt: true, allDay: true,
  location: true, notes: true, away: true, everyone: true, attendeeUserIds: true, leadUserId: true, headcount: true,
  breakMinutes: true, projectId: true, taskId: true, clientKey: true, placeId: true, fromPlaceId: true,
  fromLocation: true, crewId: true, bookableIds: true, distanceKm: true, shiftId: true, leg: true, seriesId: true,
  repeat: true, seriesDay: true, publishedAt: true, createdByUserId: true, updatedByUserId: true,
  createdAt: true, updatedAt: true,
  place: PLACE_FIELDS, fromPlace: PLACE_FIELDS,
  crew: { select: { id: true, name: true, colour: true } },
  answers: { select: { userId: true, answer: true, note: true, startedAt: true, finishedAt: true } },
  // A shift is answered for its journeys too.
  shift: { select: { answers: { select: { userId: true, answer: true } } } },
} as const satisfies Prisma.NessieCalendarEventSelect
export type NessieEventRow = Prisma.NessieCalendarEventGetPayload<{ select: typeof NESSIE_EVENT_FIELDS }>

export const repeatOf = (stored: unknown): CalendarRepeat | null => {
  const parsed = CalendarRepeatSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

const distinct = (values: readonly (string | null)[]): string[] =>
  [...new Set(values.flatMap((value) => (value ? [value] : [])))]

const withPlace = (place: NessieEventPlace | null) =>
  place ? { id: place.id, name: place.name, address: place.address } : undefined

type Answering = Pick<NessieEventRow, 'shift' | 'answers' | 'everyone' | 'attendeeUserIds'>
type Answer = Partial<NessieEventRow['answers'][number]> & { userId: string }
/**
 * What the people on it answered. A shift's journey is answered with the
 * shift. An answer of somebody no longer named is nobody's.
 */
const answersTo = (row: Answering): Answer[] => {
  const given: readonly Answer[] = row.shift?.answers ?? row.answers
  return given.filter((answer) => row.everyone || row.attendeeUserIds.includes(answer.userId))
}

/** Whether somebody on it said they cannot, so that it takes none of their time. */
export const saidNo = (row: Answering, userId: string): boolean =>
  answersTo(row).some((answer) => answer.userId === userId && answer.answer === 'declined')

/** Which way a shift's journey goes. A journey of its own goes one way and says nothing. */
export const legOf = (row: Pick<NessieEventRow, 'shiftId' | 'leg'>): Pick<NessieCalendarEvent, 'leg'> =>
  (row.shiftId ? { leg: row.leg === 'back' ? 'back' : 'there' } : {})

/** The rows as this reader sees them, in the order given. */
export const presentNessieEvents = async (
  db: NessieCalendarDb,
  viewer: Pick<NessieCalendarViewer, 'organizationId' | 'teamId' | 'userId'>,
  rows: readonly NessieEventRow[],
  accessibleProjectIds: readonly string[],
): Promise<NessieCalendarEvent[]> => {
  const openable = new Set(accessibleProjectIds)
  const projectIds = distinct(rows.map((row) => row.projectId)).filter((projectId) => openable.has(projectId))
  const taskIds = distinct(rows.map((row) => row.taskId))
  const bookableIds = distinct(rows.flatMap((row) => row.bookableIds))
  const [projects, tasks, bookables] = await Promise.all([
    projectIds.length === 0 ? [] : db.project.findMany({
      where: { id: { in: projectIds }, organizationId: viewer.organizationId, deletedAt: null },
      select: { id: true, name: true },
    }),
    taskIds.length === 0 ? [] : db.task.findMany({
      where: { AND: [
        projectTaskVisibilityWhere({
          accessibleProjectIds: [...openable], actorUserId: viewer.userId, teamId: viewer.teamId,
        }),
        { id: { in: taskIds }, organizationId: viewer.organizationId },
      ] },
      select: { id: true, title: true, number: true, projectId: true, status: true },
    }),
    bookableIds.length === 0 ? [] : db.nessieCalendarBookable.findMany({
      where: { id: { in: bookableIds }, organizationId: viewer.organizationId, teamId: viewer.teamId },
      select: { id: true, name: true, kind: true },
    }),
  ])
  const projectOf = new Map(projects.map((project) => [project.id, project]))
  const taskOf = new Map(tasks.map((task) => [task.id, task]))
  const bookableOf = new Map(bookables.map((bookable) => [bookable.id, bookable]))

  return rows.map((row): NessieCalendarEvent => {
    const project = row.projectId ? projectOf.get(row.projectId) : undefined
    const task = row.taskId ? taskOf.get(row.taskId) : undefined
    const client = row.clientKey ? parseCalendarRecordKey(row.clientKey) : null
    const booked = row.bookableIds.flatMap((id) => bookableOf.get(id) ?? [])
    const repeat = row.seriesId ? repeatOf(row.repeat) : null
    const answers = answersTo(row)
    return {
      id: row.id,
      calendarId: row.calendarId,
      kind: row.kind,
      ...(row.draft ? { draft: true as const } : {}),
      title: row.title,
      start: row.startsAt.toISOString(),
      end: row.endsAt.toISOString(),
      allDay: row.allDay,
      ...(row.location ? { location: row.location } : {}),
      ...(row.notes ? { notes: row.notes } : {}),
      away: row.away,
      everyone: row.everyone,
      attendees: row.attendeeUserIds,
      ...(project ? { project } : {}),
      ...(task ? { task: {
        id: task.id, title: task.title ?? '', number: task.number, projectId: task.projectId, done: task.status === 'done',
      } } : {}),
      ...(client ? { client: { ...client, teamId: viewer.teamId } } : {}),
      ...(row.place ? { place: withPlace(row.place) } : {}),
      ...(row.fromPlace ? { fromPlace: withPlace(row.fromPlace) } : {}),
      ...(row.fromLocation ? { fromLocation: row.fromLocation } : {}),
      ...(row.crew
        ? { crew: { id: row.crew.id, name: row.crew.name, colour: parsePersonColour(row.crew.colour) } } : {}),
      ...(row.leadUserId ? { leadUserId: row.leadUserId } : {}),
      ...(row.headcount !== null ? { headcount: row.headcount } : {}),
      ...(row.breakMinutes !== null ? { breakMinutes: row.breakMinutes } : {}),
      ...(row.distanceKm !== null ? { distanceKm: row.distanceKm } : {}),
      ...(booked.length > 0 ? { bookables: booked } : {}),
      ...(row.shiftId ? { shiftId: row.shiftId } : {}),
      ...legOf(row),
      ...(repeat && row.seriesId ? { seriesId: row.seriesId, repeat } : {}),
      ...(answers.length > 0 ? { answers: answers.map((answer) => ({
        userId: answer.userId,
        answer: answer.answer ?? null,
        ...(answer.note ? { note: answer.note } : {}),
        ...(answer.startedAt ? { startedAt: answer.startedAt.toISOString() } : {}),
        ...(answer.finishedAt ? { finishedAt: answer.finishedAt.toISOString() } : {}),
      })) } : {}),
    }
  })
}

const EVENTS_PAGE = 2000

/**
 * Every event matching `where`, earliest first, read whole a page at a time.
 * Free time and clashes are worked out from what comes back, so a range is
 * never cut short: a missing event would read as a free person.
 */
export const readAllNessieEvents = async (
  db: NessieCalendarDb, where: Prisma.NessieCalendarEventWhereInput,
): Promise<NessieEventRow[]> => {
  const read: NessieEventRow[] = []
  let after: string | undefined
  for (;;) {
    const page = await db.nessieCalendarEvent.findMany({
      where,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: EVENTS_PAGE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: NESSIE_EVENT_FIELDS,
    })
    read.push(...page)
    if (page.length < EVENTS_PAGE) return read
    after = page[page.length - 1]!.id
  }
}

/** Where an event is, in one line: what was written, else the place's address or name. */
export const whereItIs = (row: {
  location: string | null; place: { name: string; address: string } | null
}): string | null => row.location || (row.place ? [row.place.name, row.place.address].filter(Boolean).join(', ') : null)
