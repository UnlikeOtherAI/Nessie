import { Prisma } from '@prisma/client'
import {
  NESSIE_EVENT_MAX_DAYS, NessieEventPatchSchema,
  type NessieCalendarEvent, type NessieEventPatch, type NessieEventScope, type NessieEventWrite,
} from '@nessie/schemas'

import {
  calendarForNewEvent, changeableCalendar, inViewerTeam, NessieCalendarError,
  type NessieCalendarDb, type NessieCalendarRow, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { tellPeopleOfChanges, type NessieEventChange } from './nessie-calendar-alerts.js'
import { syncJourneys, travelOfShift, type ShiftTravel } from './nessie-calendar-journeys.js'
import { columnsOf, EMPTY_EVENT_COLUMNS, settleLinks } from './nessie-calendar-links.js'
import {
  NESSIE_EVENT_FIELDS, presentNessieEvents, readAllNessieEvents, repeatOf, type NessieEventRow,
} from './nessie-calendar-present.js'
import {
  eventsInScope, leaveSeries, movedWithSeries, replaceSeries, sameRepeat, type EventTimes,
} from './nessie-calendar-series.js'
import { readTimeZone } from './person-time-zone.js'
import { listAccessibleProjectIds } from './project-structure.js'

/**
 * Writing the events of calendars kept in Nessie
 * (docs/standards/nessie-calendars.md). Everything one write does happens
 * together or not at all: the event, the rest of its series, its journeys and
 * the bells of the people it concerns.
 */

type Tx = Prisma.TransactionClient

/** Run in one transaction, joining the caller's when there is one. */
export const inCalendarTransaction = <T>(db: NessieCalendarDb, run: (tx: Tx) => Promise<T>): Promise<T> =>
  '$transaction' in db && typeof db.$transaction === 'function'
    // A year of a daily shift with journeys is a thousand rows: more than the
    // five seconds a transaction gets by default.
    ? db.$transaction(run, { timeout: 30_000, maxWait: 10_000 }) : run(db)

const zoneOf = async (tx: Tx, viewer: NessieCalendarViewer): Promise<string> =>
  (await readTimeZone(tx, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, userId: viewer.userId,
  })).timeZone

const readEvent = async (tx: Tx, viewer: NessieCalendarViewer, eventId: string): Promise<NessieEventRow> => {
  const event = await tx.nessieCalendarEvent.findFirst({
    where: { ...inViewerTeam(viewer), id: eventId }, select: NESSIE_EVENT_FIELDS,
  })
  if (!event) throw new NessieCalendarError('not_found', 'That event is not in this team.')
  return event
}

const readEvents = async (
  tx: Tx, viewer: NessieCalendarViewer, ids: readonly string[],
): Promise<Map<string, NessieEventRow>> =>
  new Map((await readAllNessieEvents(tx, { ...inViewerTeam(viewer), id: { in: [...ids] } }))
    .map((row) => [row.id, row]))

const presentOne = async (tx: Tx, viewer: NessieCalendarViewer, eventId: string): Promise<NessieCalendarEvent> => {
  const [event] = await presentNessieEvents(
    tx, viewer, [await readEvent(tx, viewer, eventId)], await listAccessibleProjectIds(tx, viewer))
  return event!
}

/** The event with its calendar, when both are in this person's team and they may change the calendar. */
const changeableEvent = async (
  tx: Tx, viewer: NessieCalendarViewer, eventId: string,
): Promise<{ event: NessieEventRow; calendar: NessieCalendarRow }> => {
  const event = await readEvent(tx, viewer, eventId)
  return { event, calendar: await changeableCalendar(tx, viewer, event.calendarId) }
}

export const createNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendarId: string, input: NessieEventWrite,
): Promise<NessieCalendarEvent> => inCalendarTransaction(db, async (tx) => {
  const calendar = await calendarForNewEvent(tx, viewer, calendarId)
  const columns = {
    ...EMPTY_EVENT_COLUMNS, title: input.title,
    ...await settleLinks(tx, viewer, { calendar, columns: columnsOf(input), clientTeamId: input.client?.teamId }),
  }
  const draft = input.draft === true && calendar.ownerKind !== 'person'
  const row = await tx.nessieCalendarEvent.create({
    data: {
      ...columns, ...inViewerTeam(viewer), calendarId: calendar.id, createdByUserId: viewer.userId, draft,
      publishedAt: draft ? null : new Date(), startsAt: new Date(input.start), endsAt: new Date(input.end),
    },
    select: NESSIE_EVENT_FIELDS,
  })
  const { made } = input.repeat
    ? await replaceSeries(tx, viewer, row, input.repeat, await zoneOf(tx, viewer)) : { made: [] }
  if (input.travel) await syncJourneys(tx, viewer, [row, ...made], input.travel)
  await tellPeopleOfChanges(tx, viewer, [row, ...made].map((after) => ({ before: null, after })))
  return presentOne(tx, viewer, row.id)
})

/** Where the event goes: a start alone moves it, an end alone makes it longer or shorter. */
const timesOf = (event: EventTimes, patch: Pick<NessieEventPatch, 'start' | 'end'>): EventTimes => {
  const startsAt = patch.start ? new Date(patch.start) : event.startsAt
  const endsAt = patch.end ? new Date(patch.end)
    : new Date(startsAt.getTime() + (event.endsAt.getTime() - event.startsAt.getTime()))
  const span = endsAt.getTime() - startsAt.getTime()
  if (!(span > 0)) throw new NessieCalendarError('invalid', 'An event must end after it starts.')
  if (span > NESSIE_EVENT_MAX_DAYS * 24 * 60 * 60 * 1000) {
    throw new NessieCalendarError('invalid', `An event is at most ${NESSIE_EVENT_MAX_DAYS} days.`)
  }
  return { startsAt, endsAt }
}

const sameTimes = (left: EventTimes, right: EventTimes): boolean =>
  left.startsAt.getTime() === right.startsAt.getTime() && left.endsAt.getTime() === right.endsAt.getTime()

/**
 * A change to a shift's own journey is a change to the shift's travel: its
 * near end is the shift's start or end and stays there, so only its length,
 * its far end, its driver and its distance are the journey's to change.
 */
const travelWithJourneyChanged = async (
  tx: Tx, journey: NessieEventRow, patch: NessieEventPatch,
): Promise<ShiftTravel> => {
  const travel = await travelOfShift(tx, journey.shiftId!)
  const leg = journey.leg === 'back' ? 'back' : 'there'
  const current = travel[leg]!
  const times = timesOf(journey, leg === 'there' ? { start: patch.start, end: journey.endsAt.toISOString() }
    : { start: journey.startsAt.toISOString(), end: patch.end })
  const farPlace = leg === 'there' ? patch.fromPlaceId : patch.placeId
  const farLocation = leg === 'there' ? patch.fromLocation : patch.location
  return { ...travel, [leg]: {
    minutes: Math.max(1, Math.round((times.endsAt.getTime() - times.startsAt.getTime()) / 60_000)),
    fromPlaceId: farPlace === undefined ? current.fromPlaceId : farPlace,
    fromLocation: farLocation === undefined ? current.fromLocation : farLocation || null,
    driverUserId: patch.leadUserId === undefined ? current.driverUserId : patch.leadUserId,
    distanceKm: patch.distanceKm === undefined ? current.distanceKm : patch.distanceKm,
  } }
}

/** What people answered about a time or a place no longer stands once it changes, unless they have started. */
const clearStaleAnswers = async (tx: Tx, changes: readonly NessieEventChange[]): Promise<void> => {
  const moved = changes.flatMap(({ before, after }) => (before && after
    && (!sameTimes(before, after) || before.placeId !== after.placeId || before.location !== after.location)
    ? [after.id] : []))
  if (moved.length > 0) {
    await tx.nessieCalendarEventAnswer.deleteMany({ where: { eventId: { in: moved }, startedAt: null } })
  }
  for (const { before, after } of changes) {
    if (!before || !after || after.everyone || before.answers.length === 0) continue
    await tx.nessieCalendarEventAnswer.deleteMany({
      where: { eventId: after.id, userId: { notIn: after.attendeeUserIds } },
    })
  }
}

export const patchNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string, patch: NessieEventPatch,
): Promise<NessieCalendarEvent> => inCalendarTransaction(db, async (tx) => {
  const { event, calendar } = await changeableEvent(tx, viewer, eventId)
  if (event.shiftId) {
    const shift = await readEvent(tx, viewer, event.shiftId)
    const travel = await travelWithJourneyChanged(tx, event, patch)
    await syncJourneys(tx, viewer, await eventsInScope(tx, viewer, shift, patch.scope), travel)
    return presentOne(tx, viewer, eventId)
  }
  if (patch.draft === true && !event.draft) {
    throw new NessieCalendarError('invalid', 'It is published already. Remove it to take it off people’s calendars.')
  }
  const target = patch.calendarId && patch.calendarId !== event.calendarId
    ? await changeableCalendar(tx, viewer, patch.calendarId) : calendar
  const columns = await settleLinks(tx, viewer, {
    calendar: target, columns: columnsOf(patch), current: event, clientTeamId: patch.client?.teamId,
  })
  const times = timesOf(event, patch)
  const publishing = event.draft && (patch.draft === false || target.ownerKind === 'person')
  const zone = await zoneOf(tx, viewer)
  const before = await eventsInScope(tx, viewer, event, patch.scope)
  const ids = before.map((row) => row.id)
  const repeatChanges = patch.repeat !== undefined
    && !sameRepeat(patch.repeat, event.seriesId ? repeatOf(event.repeat) : null)

  await tx.nessieCalendarEvent.updateMany({
    where: { id: { in: ids } },
    data: {
      ...columns, calendarId: target.id, updatedByUserId: viewer.userId,
      ...(publishing ? { draft: false, publishedAt: new Date() } : {}),
    },
  })
  if (!sameTimes(event, times)) {
    for (const row of before) {
      await tx.nessieCalendarEvent.update({
        where: { id: row.id },
        data: row.id === event.id && patch.scope === 'one' ? times
          : { ...movedWithSeries(row, event, times, zone), ...(row.id === event.id ? times : {}) },
      })
    }
  }
  if (target.id !== calendar.id) await leaveSeries(tx, viewer, event, before)

  const { gone, made } = repeatChanges
    ? await replaceSeries(tx, viewer, await readEvent(tx, viewer, eventId), patch.repeat ?? null, zone)
    : { gone: [], made: [] }

  const rows = await readEvents(tx, viewer, ids)
  const changes: NessieEventChange[] = [
    ...before.map((row) => ({ before: row, after: rows.get(row.id) ?? null })),
    ...gone.filter((row) => !ids.includes(row.id)).map((row) => ({ before: row, after: null })),
    ...made.map((after) => ({ before: null, after })),
  ]

  await clearStaleAnswers(tx, changes)
  const travel = patch.travel ?? (made.length > 0 ? await travelOfShift(tx, eventId) : undefined)
  await syncJourneys(tx, viewer, [...rows.values(), ...made], travel)
  await tellPeopleOfChanges(tx, viewer, changes)
  return presentOne(tx, viewer, eventId)
})

/**
 * Replace an event, as a program that holds all of it writes it. What it was
 * linked to stays unless the write names it, so a program from before links
 * existed never clears one it does not know about.
 */
export const updateNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string, input: NessieEventWrite,
): Promise<NessieCalendarEvent> => {
  const { draft, ...rest } = input
  return patchNessieEvent(db, viewer, eventId, NessieEventPatchSchema.parse({
    ...rest, location: input.location ?? null, notes: input.notes ?? null, ...(draft === false ? { draft } : {}), scope: 'one',
  }))
}

export const removeNessieEvent = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, eventId: string, scope: NessieEventScope = 'one',
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  const { event } = await changeableEvent(tx, viewer, eventId)
  if (event.shiftId) {
    // Taking one way off a shift: the shift stays, and so does the other way.
    const shift = await readEvent(tx, viewer, event.shiftId)
    const travel = await travelOfShift(tx, event.shiftId)
    await syncJourneys(tx, viewer, await eventsInScope(tx, viewer, shift, scope),
      { ...travel, [event.leg === 'back' ? 'back' : 'there']: null })
    return
  }
  const gone = await eventsInScope(tx, viewer, event, scope)
  // Told first: the bell copies what the shift was, and an alert about it goes with it.
  await tellPeopleOfChanges(tx, viewer, gone.map((before) => ({ before, after: null })))
  await tx.nessieCalendarEvent.deleteMany({ where: { id: { in: gone.map((row) => row.id) } } })
})
