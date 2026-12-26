import type { NessieEventAnswerWrite, NessieEventProgressWrite } from '@nessie/schemas'
import { openPlaces } from '@nessie/schemas'
import { Prisma } from '@prisma/client'

import {
  canReadCalendar, inViewerTeam, NESSIE_CALENDAR_FIELDS, NessieCalendarError,
  type NessieCalendarDb, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { tellPlanner } from './nessie-calendar-alerts.js'
import { inCalendarTransaction } from './nessie-calendar-events.js'
import { syncJourneys } from './nessie-calendar-journeys.js'
import { NESSIE_EVENT_FIELDS, presentNessieEvents, type NessieEventRow } from './nessie-calendar-present.js'
import { listAccessibleProjectIds } from './project-structure.js'

/**
 * What a person does with work they are on (docs/standards/nessie-calendars.md
 * → "Answering, starting and taking a place"). Each is the person's own act:
 * it needs no right to change the calendar, and nobody does it for them.
 */

type Tx = Prisma.TransactionClient

const isNamed = (row: NessieEventRow, viewer: NessieCalendarViewer): boolean =>
  row.everyone || row.attendeeUserIds.includes(viewer.userId)

/** A published event, locked, so two people taking the last place are told apart. */
const lockEvent = async (tx: Tx, viewer: NessieCalendarViewer, eventId: string): Promise<NessieEventRow> => {
  await tx.$queryRaw`SELECT id FROM nessie_calendar_events WHERE id = ${eventId}::uuid FOR UPDATE`
  const row = await tx.nessieCalendarEvent.findFirst({
    where: { ...inViewerTeam(viewer), id: eventId, draft: false }, select: NESSIE_EVENT_FIELDS,
  })
  if (!row) throw new NessieCalendarError('not_found', 'That event is not in this team.')
  return row
}

const namedEvent = async (tx: Tx, viewer: NessieCalendarViewer, eventId: string): Promise<NessieEventRow> => {
  const row = await lockEvent(tx, viewer, eventId)
  // Not being on it says nothing of whether it exists.
  if (!isNamed(row, viewer)) throw new NessieCalendarError('not_found', 'You are not on that event.')
  return row
}

/** Say whether they can make it, or take the answer back. A decline tells whoever planned it. */
export const answerNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string, input: NessieEventAnswerWrite,
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  const row = await namedEvent(tx, viewer, eventId)
  if (row.shiftId) throw new NessieCalendarError('invalid', 'Answer the shift the journey belongs to.')
  const data = { answer: input.answer, note: input.note || null }
  await tx.nessieCalendarEventAnswer.upsert({
    where: { eventId_userId: { eventId, userId: viewer.userId } },
    create: { eventId, userId: viewer.userId, ...data }, update: data,
  })
  const before = row.answers.find((answer) => answer.userId === viewer.userId)?.answer ?? null
  if (input.answer === 'declined' && before !== 'declined') await tellPlanner(tx, viewer, row, 'declined', input.note)
})

/** Note that they started or finished, now, or clear both. Starting says they are there, so it accepts too. */
export const progressNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string, input: NessieEventProgressWrite,
  now: Date = new Date(),
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  const row = await namedEvent(tx, viewer, eventId)
  if (row.kind !== 'shift') throw new NessieCalendarError('invalid', 'Only a shift is started and finished.')
  const current = row.answers.find((answer) => answer.userId === viewer.userId)
  const data = input.progress === 'reset' ? { startedAt: null, finishedAt: null }
    : input.progress === 'started' ? { answer: 'accepted' as const, startedAt: current?.startedAt ?? now, finishedAt: null }
      : { answer: 'accepted' as const, startedAt: current?.startedAt ?? row.startsAt, finishedAt: now }
  await tx.nessieCalendarEventAnswer.upsert({
    where: { eventId_userId: { eventId, userId: viewer.userId } },
    create: { eventId, userId: viewer.userId, ...data }, update: data,
  })
})

/** Join a shift that still needs people. The one who asks first gets the last place. */
export const takeNessieEventPlace = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string,
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  const row = await lockEvent(tx, viewer, eventId)
  const projects = await listAccessibleProjectIds(tx, viewer)
  const calendar = await tx.nessieCalendar.findUnique({ where: { id: row.calendarId }, select: NESSIE_CALENDAR_FIELDS })
  if (!calendar || calendar.ownerKind === 'person' || !canReadCalendar(calendar, viewer, new Set(projects))) {
    throw new NessieCalendarError('not_found', 'That event is not in this team.')
  }
  if (row.kind !== 'shift') throw new NessieCalendarError('invalid', 'Only a shift has places to take.')
  const [shown] = await presentNessieEvents(tx, viewer, [row], projects)
  if (isNamed(row, viewer)) {
    // Somebody who said they cannot and now can: that is an answer, not a new place.
    await tx.nessieCalendarEventAnswer.upsert({
      where: { eventId_userId: { eventId, userId: viewer.userId } },
      create: { eventId, userId: viewer.userId, answer: 'accepted' }, update: { answer: 'accepted', note: null },
    })
    return
  }
  if (openPlaces(shown!) === 0) throw new NessieCalendarError('invalid', 'Every place on that shift is taken.')
  const after = await tx.nessieCalendarEvent.update({
    where: { id: eventId },
    data: { attendeeUserIds: [...row.attendeeUserIds, viewer.userId], updatedByUserId: viewer.userId },
    select: NESSIE_EVENT_FIELDS,
  })
  await tx.nessieCalendarEventAnswer.upsert({
    where: { eventId_userId: { eventId, userId: viewer.userId } },
    create: { eventId, userId: viewer.userId, answer: 'accepted' }, update: { answer: 'accepted' },
  })
  await syncJourneys(tx, viewer, [after])
  await tellPlanner(tx, viewer, after, 'taken')
})
