import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import {
  addZonedDays, repeatDates, zonedClockOf, zonedDaysBetween, zonedInstant,
  type CalendarRepeat, type NessieEventScope, type ZonedDate,
} from '@nessie/schemas'

import { inViewerTeam, type NessieCalendarViewer } from './nessie-calendar-access.js'
import { NESSIE_EVENT_FIELDS, readAllNessieEvents, repeatOf, type NessieEventRow } from './nessie-calendar-present.js'

/**
 * Repeating events (docs/standards/nessie-calendars.md → "Repeating"). Each
 * occurrence is an event of its own that shares a `seriesId`. Days and times
 * of day are the clock's in the zone of whoever writes, so eight in the
 * morning stays eight in the morning across a clock change.
 */

type Tx = Prisma.TransactionClient
export type EventTimes = { startsAt: Date; endsAt: Date }

const dateKey = (date: ZonedDate): string =>
  `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`
const dateOfKey = (key: string): ZonedDate => {
  const [year, month, day] = key.split('-').map(Number) as [number, number, number]
  return { year, month, day }
}

/** The same clock times, starting on another date. */
const timesOn = (times: EventTimes, date: ZonedDate, zone: string): EventTimes => {
  const start = zonedClockOf(times.startsAt, zone)
  const end = zonedClockOf(times.endsAt, zone)
  return {
    startsAt: zonedInstant(date, start.minutes, zone),
    endsAt: zonedInstant(addZonedDays(date, zonedDaysBetween(start.date, end.date)), end.minutes, zone),
  }
}

/** The same clock times, a number of days later or earlier. */
export const timesMovedByDays = (times: EventTimes, days: number, zone: string): EventTimes =>
  timesOn(times, addZonedDays(zonedClockOf(times.startsAt, zone).date, days), zone)

/**
 * Where another event of the series goes when one of them went from `before`
 * to `after`: as many days on or back, at the new times of day. The day its
 * rule put it on moves with it.
 */
export const movedWithSeries = (
  row: Pick<NessieEventRow, 'startsAt' | 'seriesDay'>, before: EventTimes, after: EventTimes, zone: string,
): EventTimes & { seriesDay: string | null } => {
  const days = zonedDaysBetween(zonedClockOf(before.startsAt, zone).date, zonedClockOf(after.startsAt, zone).date)
  return {
    ...timesOn(after, addZonedDays(zonedClockOf(row.startsAt, zone).date, days), zone),
    seriesDay: row.seriesDay ? dateKey(addZonedDays(dateOfKey(row.seriesDay), days)) : null,
  }
}

/** The events a change with this scope reaches, the event itself first. */
export const eventsInScope = async (
  tx: Tx, viewer: NessieCalendarViewer, event: NessieEventRow, scope: NessieEventScope,
): Promise<NessieEventRow[]> => {
  if (scope === 'one' || !event.seriesId) return [event]
  const others = await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), seriesId: event.seriesId, id: { not: event.id },
    ...(scope === 'following' ? { startsAt: { gte: event.startsAt } } : {}),
  })
  return [event, ...others]
}

export const sameRepeat = (left: CalendarRepeat | null, right: CalendarRepeat | null): boolean => {
  const key = (rule: CalendarRepeat | null) => rule && JSON.stringify(Object.entries(rule)
    .map(([name, value]) => [name, Array.isArray(value) ? [...value].sort() : value])
    .sort(([a], [b]) => String(a).localeCompare(String(b))))
  return key(left) === key(right)
}

const asJson = (rule: CalendarRepeat) => rule as unknown as Prisma.InputJsonValue

const copyColumns = (row: NessieEventRow) => ({
  calendarId: row.calendarId, kind: row.kind, draft: row.draft, title: row.title, allDay: row.allDay,
  location: row.location, notes: row.notes, away: row.away, everyone: row.everyone,
  attendeeUserIds: row.attendeeUserIds,
  leadUserId: row.leadUserId, headcount: row.headcount, breakMinutes: row.breakMinutes, projectId: row.projectId,
  taskId: row.taskId, clientKey: row.clientKey, placeId: row.placeId, fromPlaceId: row.fromPlaceId,
  fromLocation: row.fromLocation, crewId: row.crewId, bookableIds: row.bookableIds, distanceKm: row.distanceKm,
})

/** Copies of events at other times, in the order given; no journeys, answers or series come with them. */
export const copyEvents = async (
  tx: Tx, viewer: NessieCalendarViewer,
  copies: readonly { row: NessieEventRow; times: EventTimes; draft?: boolean;
    series?: { id: string; day: string; repeat: CalendarRepeat } }[],
): Promise<NessieEventRow[]> => {
  if (copies.length === 0) return []
  const ids = copies.map(() => randomUUID())
  await tx.nessieCalendarEvent.createMany({ data: copies.map(({ row, times, draft, series }, index) => {
    const isDraft = draft ?? row.draft
    return {
      ...copyColumns(row), ...inViewerTeam(viewer), ...times, id: ids[index]!, draft: isDraft,
      publishedAt: isDraft ? null : new Date(), createdByUserId: viewer.userId,
      ...(series ? { seriesId: series.id, seriesDay: series.day, repeat: asJson(series.repeat) } : {}),
    }
  }) })
  const made = new Map((await tx.nessieCalendarEvent.findMany({
    where: { id: { in: ids } }, select: NESSIE_EVENT_FIELDS,
  })).map((row) => [row.id, row]))
  return ids.flatMap((id) => made.get(id) ?? [])
}

const NO_SERIES = { seriesId: null, seriesDay: null, repeat: Prisma.DbNull }

/** The days of a series that come before a cut: they stay, and their rule says where they now end. */
const endEarlier = async (tx: Tx, earlier: readonly NessieEventRow[]): Promise<void> => {
  const ids = earlier.map((row) => row.id)
  const rule = repeatOf(earlier[0]?.repeat)
  const last = earlier.map((row) => row.seriesDay ?? '').sort().at(-1)
  await tx.nessieCalendarEvent.updateMany({
    where: { id: { in: ids } },
    data: earlier.length > 1 && rule && last ? { repeat: asJson({ ...rule, until: last }) } : NO_SERIES,
  })
}

/**
 * A series lives on one calendar, so that who may change it has one answer.
 * What moves to another calendar without the rest leaves the series: one alone
 * no longer repeats, several go on as a series of their own.
 */
export const leaveSeries = async (
  tx: Tx, viewer: NessieCalendarViewer, event: NessieEventRow, moved: readonly NessieEventRow[],
): Promise<void> => {
  if (!event.seriesId) return
  const ids = moved.map((row) => row.id)
  const rest = await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), seriesId: event.seriesId, id: { notIn: ids },
  })
  if (rest.length === 0) return
  if (rest.every((row) => (row.seriesDay ?? '') < (event.seriesDay ?? ''))) await endEarlier(tx, rest)
  await tx.nessieCalendarEvent.updateMany({
    where: { id: { in: ids } }, data: ids.length > 1 ? { seriesId: randomUUID() } : NO_SERIES,
  })
}

/**
 * Give an event a new repeat, or none, from itself on. The days before it stay
 * as they are, as a series that ends sooner. A later day the new rule still
 * falls on keeps its event, with whatever was changed or answered on it; a day
 * it no longer falls on loses its event, and a new day gets a copy of this one.
 */
export const replaceSeries = async (
  tx: Tx, viewer: NessieCalendarViewer, event: NessieEventRow, repeat: CalendarRepeat | null, zone: string,
): Promise<{ gone: NessieEventRow[]; made: NessieEventRow[] }> => {
  const first = dateKey(zonedClockOf(event.startsAt, zone).date)
  const days = repeat ? repeatDates(repeat, first).slice(1) : []
  const others = event.seriesId ? await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), seriesId: event.seriesId, id: { not: event.id },
  }) : []
  const from = event.seriesDay ?? first
  const earlier = others.filter((row) => (row.seriesDay ?? '') < from)
  const later = others.filter((row) => (row.seriesDay ?? '') >= from)
  if (earlier.length > 0) await endEarlier(tx, earlier)

  const kept = later.filter((row) => row.seriesDay !== null && days.includes(row.seriesDay))
  const gone = later.filter((row) => !kept.includes(row))
  if (gone.length > 0) await tx.nessieCalendarEvent.deleteMany({ where: { id: { in: gone.map((row) => row.id) } } })
  if (!repeat || days.length === 0) {
    await tx.nessieCalendarEvent.update({ where: { id: event.id }, data: NO_SERIES })
    return { gone, made: [] }
  }
  const id = event.seriesId && earlier.length === 0 ? event.seriesId : randomUUID()
  await tx.nessieCalendarEvent.updateMany({
    where: { id: { in: [event.id, ...kept.map((row) => row.id)] } }, data: { seriesId: id, repeat: asJson(repeat) },
  })
  await tx.nessieCalendarEvent.update({ where: { id: event.id }, data: { seriesDay: first } })
  const keptDays = new Set(kept.map((row) => row.seriesDay))
  const made = await copyEvents(tx, viewer, days.filter((day) => !keptDays.has(day)).map((day) =>
    ({ row: event, times: timesOn(event, dateOfKey(day), zone), series: { id, day, repeat } })))
  return { gone, made }
}
