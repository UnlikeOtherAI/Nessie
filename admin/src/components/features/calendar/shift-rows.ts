import {
  busyIntervalsOf, markRepeatedChecks, openPlaces, peopleOnEvent, plannedTime, scheduleChecks,
  type CalendarSchedule, type NessieCalendarEvent, type NessieEventPatch, type ScheduleCheck, type ScheduleCheckPerson,
  type TeamCalendarPerson,
} from '@nessie/schemas'

import { addDays, dayKey, localDate } from '../team-calendar/days'
import type { ShiftRowsBy } from './calendar-address'

/**
 * The shift board as values (docs/standards/nessie-calendars.md → "Shifts"):
 * which rows it has for each way of looking at it, what is in a cell, and what
 * changes when a shift is put in another one. Pure, and the phone's cards use
 * the same rows.
 */

/** A row's key: the id of what it is for, or one of the two rows that are for nothing in particular. */
export const OPEN_ROW = 'open'
export const NONE_ROW = 'none'

export type ShiftRow = {
  key: string
  /** Null for the open and the none row, which are named by the page. */
  name: string | null
  /** What the row is for has no name: a teammate whose name is not known. */
  userId?: string
  self?: boolean
  events: NessieCalendarEvent[]
}

/** Everything planned the reader may see in the range, once each. */
export const scheduledEvents = (schedule: CalendarSchedule): NessieCalendarEvent[] => {
  const seen = new Map<string, NessieCalendarEvent>()
  for (const event of [...schedule.calendars.flatMap((calendar) => calendar.events), ...schedule.mine]) {
    seen.set(event.id, event)
  }
  return [...seen.values()].sort((left, right) => Date.parse(left.start) - Date.parse(right.start))
}
/**
 * What the Shifts page is about: shifts and journeys. A person's holiday is on
 * their row too, because it takes their day.
 */
export const isShiftWork = (event: NessieCalendarEvent): boolean => event.kind === 'shift' || event.kind === 'journey'

const keysOf = (events: readonly NessieCalendarEvent[]) => events.map((event) => event.id)
const byStart = (left: NessieCalendarEvent, right: NessieCalendarEvent) =>
  Date.parse(left.start) - Date.parse(right.start)
const named = <T extends { id: string; name: string }>(
  things: readonly T[], events: readonly NessieCalendarEvent[],
  idsOf: (event: NessieCalendarEvent) => readonly string[],
): ShiftRow[] => things.map((thing) => ({
  key: thing.id, name: thing.name, events: events.filter((event) => idsOf(event).includes(thing.id)).sort(byStart),
}))
const distinct = <T extends { id: string; name: string }>(things: readonly (T | undefined)[]): T[] =>
  [...new Map(things.flatMap((thing) => (thing ? [[thing.id, thing] as const] : []))).values()]
    .sort((left, right) => left.name.localeCompare(right.name))

export const shiftRows = (schedule: CalendarSchedule, by: ShiftRowsBy): ShiftRow[] => {
  const all = scheduledEvents(schedule)
  const work = all.filter(isShiftWork)
  const open: ShiftRow = { key: OPEN_ROW, name: null, events: work.filter((event) => openPlaces(event) > 0) }
  const rest = (idsOf: (event: NessieCalendarEvent) => readonly string[]): ShiftRow[] => {
    const events = work.filter((event) => idsOf(event).length === 0)
    return events.length > 0 ? [{ key: NONE_ROW, name: null, events }] : []
  }
  if (by === 'person') {
    const everyone = schedule.people.map((person) => person.userId)
    const onRow = all.filter((event) => isShiftWork(event) || event.away)
    const people = schedule.people.map((person) => ({
      key: person.userId, name: person.displayName, userId: person.userId, self: person.self,
      events: onRow.filter((event) => peopleOnEvent(event, everyone).includes(person.userId)).sort(byStart),
    }))
    // Work with nobody on it is on no person's row: a journey stands beside its shift
    // that needs people, the rest by itself.
    const held = new Set([open, ...people].flatMap((row) => keysOf(row.events)))
    const needed = new Set(keysOf(open.events))
    const left = work.filter((event) => !held.has(event.id))
    const beside = left.filter((event) => event.shiftId && needed.has(event.shiftId))
    const nobody = left.filter((event) => !beside.includes(event))
    return [
      { ...open, events: [...open.events, ...beside].sort(byStart) },
      ...(nobody.length > 0 ? [{ key: NONE_ROW, name: null, events: nobody }] : []), ...people,
    ]
  }
  const ids = by === 'crew' ? (event: NessieCalendarEvent) => (event.crew ? [event.crew.id] : [])
    : by === 'project' ? (event: NessieCalendarEvent) => (event.project ? [event.project.id] : [])
      : by === 'place' ? (event: NessieCalendarEvent) => (event.place ? [event.place.id] : [])
        : (event: NessieCalendarEvent) => (event.bookables ?? []).map((bookable) => bookable.id)
  const things = by === 'crew' ? schedule.crews
    : by === 'project' ? distinct(work.map((event) => event.project))
      // Only the places something is at: a team keeps hundreds, and a row of nothing says nothing.
      : by === 'place' ? distinct(work.map((event) => event.place)) : schedule.bookables
  return [open, ...named(things, work, ids), ...rest(ids)]
}

/** An event is on the day it starts, and on every day it runs through. */
export const eventOnDay = (event: Pick<NessieCalendarEvent, 'start' | 'end'>, day: Date): boolean =>
  Date.parse(event.start) < addDays(day, 1).getTime() && Date.parse(event.end) > day.getTime()

/**
 * What putting a shift in another cell changes. Between days it keeps its time
 * of day; between rows it hands over the one thing the rows are for, and
 * nothing else about the shift.
 */
export const cellChange = (
  event: NessieCalendarEvent, from: { row: string; day: Date }, onto: { row: string; day: Date }, by: ShiftRowsBy,
): Partial<NessieEventPatch> | null => {
  const change: Partial<NessieEventPatch> = {}
  if (dayKey(from.day) !== dayKey(onto.day)) {
    const start = new Date(event.start)
    const moved = new Date(start)
    moved.setDate(moved.getDate() + Math.round((onto.day.getTime() - from.day.getTime()) / (24 * 60 * 60_000)))
    change.start = moved.toISOString()
    change.end = new Date(moved.getTime() + Date.parse(event.end) - start.getTime()).toISOString()
  }
  if (from.row !== onto.row) {
    const id = onto.row === OPEN_ROW || onto.row === NONE_ROW ? null : onto.row
    if (by === 'person') {
      if (event.everyone) return null
      const rest = event.attendees.filter((userId) => userId !== from.row)
      if (id || rest.length < event.attendees.length) change.attendees = id ? [...new Set([...rest, id])] : rest
      // Taking somebody off a shift that needs them leaves their place open.
      if (!id && event.headcount === undefined) change.headcount = Math.max(1, event.attendees.length)
      if (event.leadUserId && event.leadUserId === from.row) change.leadUserId = null
    } else if (onto.row === OPEN_ROW) return Object.keys(change).length > 0 ? change : null
    // Another crew brings its own people with it.
    else if (by === 'crew') change.crewId = id
    else if (by === 'project') Object.assign(change, { projectId: id, ...(event.task ? { taskId: null } : {}) })
    else if (by === 'place') change.placeId = id
    else {
      const rest = (event.bookables ?? []).map((bookable) => bookable.id).filter((bookable) => bookable !== from.row)
      change.bookableIds = id ? [...new Set([...rest, id])] : rest
    }
  }
  return Object.keys(change).length > 0 ? change : null
}

/** What a new shift made in a cell starts with. */
export const cellStart = (row: string, by: ShiftRowsBy): Partial<{
  attendees: string[]; crewId: string; projectId: string; placeId: string; bookableIds: string[]
}> => {
  if (row === OPEN_ROW || row === NONE_ROW) return {}
  if (by === 'person') return { attendees: [row] }
  if (by === 'crew') return { crewId: row }
  if (by === 'project') return { projectId: row }
  if (by === 'place') return { placeId: row }
  return { bookableIds: [row] }
}

/** The plan's people with the time their own calendars show the reader as busy. */
export const peopleWithBusy = (
  schedule: CalendarSchedule, week: readonly TeamCalendarPerson[] | undefined,
): ScheduleCheckPerson[] => {
  const nessie = new Set(scheduledEvents(schedule).map((event) => event.id))
  const busy = new Map((week ?? []).map((person) => [person.userId, busyIntervalsOf({
    events: person.events.filter((event) => !event.eventId && !nessie.has(event.id)), timeOff: [],
  }, localDate)]))
  return schedule.people.map((person) => ({ ...person, busy: busy.get(person.userId) ?? [] }))
}

/**
 * The plan's warnings, with what people's own calendars add. The schedule is
 * answered without asking a connected calendar, so clashes with one are worked
 * out here, from the team week this reader is shown.
 */
export const checksWithBusy = (
  schedule: CalendarSchedule, week: readonly TeamCalendarPerson[] | undefined,
): ScheduleCheck[] => {
  if (!week) return schedule.checks
  const found = scheduleChecks({ events: scheduledEvents(schedule), people: peopleWithBusy(schedule, week) })
    .filter((check) => check.kind === 'busy')
  return markRepeatedChecks([...schedule.checks, ...found], scheduledEvents(schedule))
}

export const checksOf = (checks: readonly ScheduleCheck[]): ReadonlyMap<string, ScheduleCheck[]> => {
  const by = new Map<string, ScheduleCheck[]>()
  for (const check of checks) by.set(check.eventId, [...by.get(check.eventId) ?? [], check])
  return by
}

/** Each person's planned minutes in the range beside the hours they work. */
export const hoursOf = (schedule: CalendarSchedule, days: readonly Date[]) => new Map(plannedTime({
  events: scheduledEvents(schedule), people: schedule.people, from: days[0]!, to: addDays(days[days.length - 1]!, 1),
}).map((time) => [time.userId, time]))

/** What is still a draft in the range and is the reader's to publish. */
export const draftsIn = (schedule: CalendarSchedule): NessieCalendarEvent[] => {
  const changeable = new Set(schedule.calendars.filter((calendar) => calendar.canChange).map((calendar) => calendar.id))
  return scheduledEvents(schedule).filter((event) => event.draft && !event.shiftId && changeable.has(event.calendarId))
}
