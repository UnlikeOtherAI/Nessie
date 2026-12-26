import { randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { CalendarShiftAlertMetadata, CalendarShiftAlertReason } from '@nessie/schemas'

import type { NessieCalendarViewer } from './nessie-calendar-access.js'
import { whereItIs, type NessieEventRow } from './nessie-calendar-present.js'

/**
 * Telling people about planned work (docs/standards/nessie-calendars.md →
 * "The bell"). A person hears about shifts that are theirs, once for each
 * publish, change or removal, and the person who planned one hears that
 * somebody cannot make it or took an open place. Nobody hears about a draft,
 * about work that is already over, or about what they did themselves. An
 * ordinary event of a calendar still sends nothing.
 */

type Tx = Prisma.TransactionClient
export type NessieEventChange = { before: NessieEventRow | null; after: NessieEventRow | null }

const isTold = (row: NessieEventRow | null, now: Date): row is NessieEventRow => row !== null && !row.draft
  && (row.kind === 'shift' || (row.kind === 'journey' && !row.shiftId)) && row.endsAt > now

const moved = (before: NessieEventRow, after: NessieEventRow): boolean =>
  before.startsAt.getTime() !== after.startsAt.getTime() || before.endsAt.getTime() !== after.endsAt.getTime()
  || before.allDay !== after.allDay || whereItIs(before) !== whereItIs(after)

const metadataOf = (
  viewer: NessieCalendarViewer, reason: CalendarShiftAlertReason, rows: readonly NessieEventRow[], note?: string | null,
): CalendarShiftAlertMetadata => {
  const first = rows[0]!
  const where = whereItIs(first)
  return {
    teamId: viewer.teamId, reason, count: rows.length, title: first.title.slice(0, 200),
    start: first.startsAt.toISOString(), end: first.endsAt.toISOString(), allDay: first.allDay,
    ...(where ? { where: where.slice(0, 200) } : {}),
    ...(note ? { note: note.slice(0, 500) } : {}),
  }
}

const ring = async (
  tx: Tx, viewer: NessieCalendarViewer,
  bells: readonly { userId: string; eventId: string | null; metadata: CalendarShiftAlertMetadata }[],
): Promise<void> => {
  if (bells.length === 0) return
  const batch = randomUUID()
  const rows = bells.map((bell) => ({
    id: randomUUID(), organizationId: viewer.organizationId, userId: bell.userId, kind: 'calendar_shift' as const,
    nessieCalendarEventId: bell.eventId, actorUserId: viewer.userId,
    eventKey: `calendar-shift:${batch}:${bell.metadata.reason}`, metadata: bell.metadata as Prisma.InputJsonValue,
  }))
  await tx.userAlert.createMany({ data: rows, skipDuplicates: true })
  for (const row of rows) {
    await enqueueQueueJob(tx, {
      idempotencyKey: `attention:${row.id}`, payload: { alertId: row.id }, topic: 'attention.dispatch',
    })
  }
}

/**
 * Only people who exist, because an event may name an id the team no longer
 * knows, and never a guest: the calendar is the team's, and a guest is in only
 * their projects.
 */
const hearing = async (tx: Tx, viewer: NessieCalendarViewer, userIds: Iterable<string>): Promise<Set<string>> => {
  const users = await tx.user.findMany({
    where: { id: { in: [...userIds] }, guestSetups: { none: { teamId: viewer.teamId } } }, select: { id: true },
  })
  return new Set(users.map((user) => user.id))
}

/** Tell each person what changed for them. Answers how many people were told. */
export const tellPeopleOfChanges = async (
  tx: Tx, viewer: NessieCalendarViewer, changes: readonly NessieEventChange[], now: Date = new Date(),
): Promise<number> => {
  const told = changes.map(({ before, after }) =>
    ({ before: isTold(before, now) ? before : null, after: isTold(after, now) ? after : null }))
    .filter(({ before, after }) => before || after)
  if (told.length === 0) return 0
  const namesEverybody = told.some(({ before, after }) => before?.everyone || after?.everyone)
  const everybody = namesEverybody
    ? (await tx.teamMember.findMany({ where: { teamId: viewer.teamId }, select: { userId: true } }))
      .map((row) => row.userId)
    : []
  const peopleOn = (row: NessieEventRow | null): readonly string[] =>
    !row ? [] : row.everyone ? everybody : row.attendeeUserIds

  const news = new Map<string, Record<'published' | 'changed' | 'removed', NessieEventRow[]>>()
  const tell = (userId: string, reason: 'published' | 'changed' | 'removed', row: NessieEventRow) => {
    if (userId === viewer.userId) return
    const mine = news.get(userId) ?? { published: [], changed: [], removed: [] }
    mine[reason].push(row)
    news.set(userId, mine)
  }
  for (const { before, after } of told) {
    const were = new Set(peopleOn(before))
    const are = new Set(peopleOn(after))
    for (const userId of are) {
      if (!were.has(userId)) tell(userId, 'published', after!)
      else if (moved(before!, after!)) tell(userId, 'changed', after!)
    }
    for (const userId of were) if (!are.has(userId)) tell(userId, 'removed', before!)
  }

  const known = await hearing(tx, viewer, news.keys())
  const bells = [...news].filter(([userId]) => known.has(userId)).flatMap(([userId, mine]) =>
    (['published', 'changed', 'removed'] as const).flatMap((reason) => {
      const rows = mine[reason].sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime())
      return rows.length === 0 ? [] : [{
        userId, eventId: reason === 'removed' ? null : rows[0]!.id, metadata: metadataOf(viewer, reason, rows),
      }]
    }))
  // What a person has not read yet about the same shift is out of date now: one line says how it stands.
  const eventIds = told.flatMap(({ after }) => (after ? [after.id] : []))
  if (eventIds.length > 0 && bells.length > 0) {
    await tx.userAlert.deleteMany({ where: {
      organizationId: viewer.organizationId, kind: 'calendar_shift', readAt: null,
      userId: { in: bells.map((bell) => bell.userId) }, nessieCalendarEventId: { in: eventIds },
    } })
  }
  await ring(tx, viewer, bells)
  return new Set(bells.map((bell) => bell.userId)).size
}

/** Tell whoever planned a shift what somebody on it said: that they cannot, or that they took an open place. */
export const tellPlanner = async (
  tx: Tx, viewer: NessieCalendarViewer, row: NessieEventRow, reason: 'declined' | 'taken', note?: string | null,
): Promise<void> => {
  if (row.createdByUserId === viewer.userId || row.endsAt <= new Date()) return
  if (!(await hearing(tx, viewer, [row.createdByUserId])).size) return
  // Changing one's mind twice is one line, about how it stands now.
  await tx.userAlert.deleteMany({ where: {
    organizationId: viewer.organizationId, kind: 'calendar_shift', readAt: null,
    userId: row.createdByUserId, actorUserId: viewer.userId, nessieCalendarEventId: row.id,
  } })
  await ring(tx, viewer, [{
    userId: row.createdByUserId, eventId: row.id, metadata: metadataOf(viewer, reason, [row], note),
  }])
}
