import { z } from 'zod'

import { intersectIntervals, mergeIntervals, subtractIntervals } from './free-time.js'
import type { NessieCalendarEvent } from './nessie-calendar.js'
import { workingIntervals, zonedDateOf, type TimeInterval, type WorkingHours } from './working-hours.js'

/**
 * What is wrong with a plan, worked out from facts alone
 * (docs/standards/nessie-calendars.md → "What the plan is checked for"). One
 * function for the Shifts page, the API, the apps and paired programs, so all
 * of them say the same. A check warns. It never stops a save, because the
 * person planning knows what the calendar does not.
 */

export const SCHEDULE_CHECK_KINDS = [
  /** One person on two things at once. */
  'double_booked',
  /** The person marked themselves away, or a holiday names them. */
  'away',
  /** Something in the person's own calendar, where the reader sees that they are busy. */
  'busy',
  'outside_hours',
  /** Fewer people named than the shift needs. */
  'short',
  /** Somebody named on it said they cannot. */
  'declined',
  /** From one place to another on one day with no journey planned. */
  'no_journey',
  /** Less time between two places than the way between them last took. */
  'late_journey',
  /** Less rest between two working days than `REST_MINUTES`. */
  'rest',
  /** A vehicle, room or piece of equipment on two things at once. */
  'bookable_taken',
  /** More people travelling than the vehicles have seats. */
  'seats',
] as const
export const ScheduleCheckSchema = z.object({
  kind: z.enum(SCHEDULE_CHECK_KINDS),
  eventId: z.string(),
  userId: z.string().optional(),
  /** The other event a clash, a journey or a rest is with. */
  otherEventId: z.string().optional(),
  bookableId: z.string().optional(),
  /** How many people or seats are missing. */
  count: z.number().int().optional(),
  /** Minutes short, for a journey; minutes of rest there are, for a rest. */
  minutes: z.number().int().optional(),
  /**
   * Another check in the same answer already says this: a clash from its other
   * side, or the same thing about a shift's own journey. A list leaves it out;
   * the event it is about is still marked.
   */
  repeats: z.literal(true).optional(),
}).strict()
export type ScheduleCheck = z.infer<typeof ScheduleCheckSchema>

/** Eleven hours between working days: the rest EU and UK working-time rules ask for. */
export const REST_MINUTES = 11 * 60
/** Two things closer than this are one stretch of work, not two days of it. */
const SAME_STRETCH_MINUTES = 60
const MINUTE = 60_000

/** How long the way between two places last took. The way back is the same way. */
export const CalendarTravelTimeSchema = z.object({
  fromPlaceId: z.string(), toPlaceId: z.string(), minutes: z.number().int(), distanceKm: z.number().nullable(),
}).strict()
export type CalendarTravelTime = z.infer<typeof CalendarTravelTimeSchema>

export type ScheduleCheckPerson = {
  userId: string
  workingHours: WorkingHours | null
  timeOff: readonly { start: string; end: string }[]
  /** Time their own calendar shows the reader as busy; absent when it was not asked. */
  busy?: readonly TimeInterval[]
}

type Planned = { event: NessieCalendarEvent; start: number; end: number }

const spanOf = (event: Pick<NessieCalendarEvent, 'start' | 'end'>) =>
  ({ start: Date.parse(event.start), end: Date.parse(event.end) })
const overlap = (left: { start: number; end: number }, right: { start: number; end: number }): boolean =>
  left.start < right.end && right.start < left.end

export const travelMinutesBetween = (
  travel: readonly CalendarTravelTime[], left: string, right: string,
): CalendarTravelTime | null => travel.find((way) =>
  (way.fromPlaceId === left && way.toPlaceId === right)
  || (way.fromPlaceId === right && way.toPlaceId === left)) ?? null

/** The people an event names, the whole roster when it names everybody. */
export const peopleOnEvent = (
  event: Pick<NessieCalendarEvent, 'attendees' | 'everyone'>, everyone: readonly string[],
): readonly string[] => event.everyone ? everyone : event.attendees

const hasDeclined = (event: NessieCalendarEvent, userId: string): boolean =>
  event.answers?.some((answer) => answer.userId === userId && answer.answer === 'declined') ?? false

/** How many more people a shift needs. Somebody who said they cannot does not count. */
export const openPlaces = (event: NessieCalendarEvent): number => {
  if (event.everyone || event.headcount === undefined) return 0
  const coming = event.attendees.filter((userId) => !hasDeclined(event, userId)).length
  return Math.max(0, event.headcount - coming)
}

/** Work that is planned: what the checks are about. An ordinary event is only something to clash with. */
const isWork = (event: NessieCalendarEvent): boolean => event.kind === 'shift' || event.kind === 'journey'

const personChecks = (
  person: ScheduleCheckPerson, on: readonly Planned[], travel: readonly CalendarTravelTime[],
): ScheduleCheck[] => {
  const found: ScheduleCheck[] = []
  const { userId } = person
  const away = [
    ...person.timeOff.map(spanOf),
    ...on.filter(({ event }) => event.away).map(({ start, end }) => ({ start, end })),
  ]
  const taking = on.filter(({ event }) => !event.away).sort((left, right) => left.start - right.start)
  const work = taking.filter(({ event }) => isWork(event) && !event.allDay)
  const hours = person.workingHours
  const zone = hours?.timeZone ?? 'UTC'
  const dateOf = (instant: number): string => {
    const date = zonedDateOf(new Date(instant), zone)
    return `${date.year}-${date.month}-${date.day}`
  }

  for (const item of taking.filter(({ event }) => isWork(event))) {
    const eventId = item.event.id
    if (away.some((stretch) => overlap(stretch, item))) found.push({ kind: 'away', eventId, userId })
    for (const other of taking) {
      if (other.event.id !== eventId && overlap(other, item)) {
        found.push({ kind: 'double_booked', eventId, userId, otherEventId: other.event.id })
      }
    }
    if (item.event.allDay) continue
    if (person.busy?.some((stretch) => overlap({
      start: stretch.start.getTime(), end: stretch.end.getTime(),
    }, item))) found.push({ kind: 'busy', eventId, userId })
    if (hours && item.event.kind === 'shift') {
      const range = { start: new Date(item.start), end: new Date(item.end) }
      if (subtractIntervals([range], workingIntervals(hours, range.start, range.end)).length > 0) {
        found.push({ kind: 'outside_hours', eventId, userId })
      }
    }
  }

  // One thing after another: enough rest between days, and a way between places.
  let last: Planned | null = null
  let shift: Planned | null = null
  let travelled = false
  for (const item of work) {
    const gap = last ? (item.start - last.end) / MINUTE : null
    if (last && gap !== null && gap > SAME_STRETCH_MINUTES && gap < REST_MINUTES
      && dateOf(last.start) !== dateOf(item.start)) {
      found.push({ kind: 'rest', eventId: item.event.id, userId, otherEventId: last.event.id, minutes: Math.round(gap) })
    }
    if (item.event.kind === 'journey') travelled = true
    else {
      const from = shift?.event.place
      const to = item.event.place
      if (shift && from && to && from.id !== to.id && item.start >= shift.end
        && dateOf(shift.start) === dateOf(item.start)) {
        const known = travelMinutesBetween(travel, from.id, to.id)
        const between = (item.start - shift.end) / MINUTE
        const about = { eventId: item.event.id, userId, otherEventId: shift.event.id }
        if (known && between < known.minutes) {
          found.push({ kind: 'late_journey', ...about, minutes: Math.round(known.minutes - between) })
        } else if (!known && !travelled) found.push({ kind: 'no_journey', ...about })
      }
      shift = item
      travelled = false
    }
    if (!last || item.end > last.end) last = item
  }
  return found
}

/**
 * Everything worth warning about in `events`. Drafts are checked like the
 * rest: finding a clash before it is published is the point.
 */
export const scheduleChecks = (input: {
  events: readonly NessieCalendarEvent[]
  people: readonly ScheduleCheckPerson[]
  bookables?: readonly { id: string; kind: string; seats: number | null }[]
  travel?: readonly CalendarTravelTime[]
}): ScheduleCheck[] => {
  const planned: Planned[] = input.events.map((event) => ({ event, ...spanOf(event) }))
  const everyone = input.people.map((person) => person.userId)
  const found: ScheduleCheck[] = []

  for (const { event } of planned.filter((item) => isWork(item.event))) {
    const missing = openPlaces(event)
    if (missing > 0) found.push({ kind: 'short', eventId: event.id, count: missing })
    for (const userId of event.attendees) {
      if (hasDeclined(event, userId)) found.push({ kind: 'declined', eventId: event.id, userId })
    }
    const vehicles = (event.bookables ?? []).flatMap((booked) =>
      input.bookables?.filter((bookable) => bookable.id === booked.id && bookable.kind === 'vehicle') ?? [])
    const seated = vehicles.length > 0 && vehicles.every((vehicle) => vehicle.seats !== null)
    if (event.kind === 'journey' && seated) {
      const seats = vehicles.reduce((total, vehicle) => total + (vehicle.seats ?? 0), 0)
      const travelling = peopleOnEvent(event, everyone).filter((userId) => !hasDeclined(event, userId)).length
      if (travelling > seats) found.push({ kind: 'seats', eventId: event.id, count: travelling - seats })
    }
  }

  const takenBy = new Map<string, Planned[]>()
  for (const item of planned) {
    for (const bookable of item.event.bookables ?? []) {
      takenBy.set(bookable.id, [...takenBy.get(bookable.id) ?? [], item])
    }
  }
  for (const [bookableId, items] of takenBy) {
    for (const item of items) {
      const other = items.find((candidate) => candidate !== item && overlap(candidate, item))
      if (other) found.push({ kind: 'bookable_taken', eventId: item.event.id, bookableId, otherEventId: other.event.id })
    }
  }

  const named = new Map<string, Planned[]>()
  for (const item of planned) {
    for (const userId of peopleOnEvent(item.event, everyone)) {
      if (hasDeclined(item.event, userId)) continue
      named.set(userId, [...named.get(userId) ?? [], item])
    }
  }
  for (const person of input.people) {
    const on = named.get(person.userId)
    if (on) found.push(...personChecks(person, on, input.travel ?? []))
  }
  return found
}

/**
 * The same checks, with every one that only says another again marked so. Two
 * shifts that clash are one thing to put right, however many of their journeys
 * are caught in it; the shifts themselves are named before their journeys.
 */
export const markRepeatedChecks = (
  checks: readonly ScheduleCheck[], events: readonly Pick<NessieCalendarEvent, 'id' | 'shiftId'>[],
): ScheduleCheck[] => {
  const shiftOf = new Map(events.flatMap((event) => (event.shiftId ? [[event.id, event.shiftId] as const] : [])))
  const first = new Map<string, { index: number; journeys: number }>()
  const keys = checks.map((check, index) => {
    const about = [check.eventId, ...(check.otherEventId ? [check.otherEventId] : [])]
    const key = [check.kind, check.userId ?? '', check.bookableId ?? '',
      ...about.map((id) => shiftOf.get(id) ?? id).sort()].join('|')
    const journeys = about.filter((id) => shiftOf.has(id)).length
    const known = first.get(key)
    if (!known || journeys < known.journeys) first.set(key, { index, journeys })
    return key
  })
  return checks.map((check, index) => (first.get(keys[index]!)!.index === index ? check : { ...check, repeats: true }))
}

/** The events that checks name and an answer does not hold already: what a clash or a short rest is with. */
export const checkedAgainst = (
  checks: readonly ScheduleCheck[], events: readonly NessieCalendarEvent[], held: ReadonlySet<string> = new Set(),
): NessieCalendarEvent[] => {
  const named = new Set(checks.map((check) => check.otherEventId))
  return events.filter((event) => named.has(event.id) && !held.has(event.id))
}

/**
 * What planning `candidate` would run into, before it is saved: `events` is
 * the plan around it, with the event as it is now when it is being changed.
 * Its own journeys move with it, so it does not clash with them. Who is still
 * missing is in the form already, and a journey is offered beside it.
 */
export const candidateChecks = (
  candidate: NessieCalendarEvent, plan: Parameters<typeof scheduleChecks>[0],
): ScheduleCheck[] => {
  const answers = plan.events.find((event) => event.id === candidate.id)?.answers
  const events = [
    ...plan.events.filter((event) => event.id !== candidate.id && event.shiftId !== candidate.id),
    { ...candidate, ...(answers ? { answers } : {}) },
  ]
  const about = scheduleChecks({ ...plan, events }).filter((check) =>
    check.eventId === candidate.id && check.kind !== 'short' && check.kind !== 'no_journey')
  return markRepeatedChecks(about, events).filter((check) => !check.repeats)
}

export type PlannedTime = {
  userId: string
  /** Shifts, less their breaks. */
  workMinutes: number
  travelMinutes: number
  /** The person's working hours in the range, less their time off; null when they set none. */
  hoursMinutes: number | null
}

const minutesIn = (intervals: readonly TimeInterval[]): number =>
  Math.round(mergeIntervals(intervals)
    .reduce((total, { start, end }) => total + (end.getTime() - start.getTime()), 0) / MINUTE)

/**
 * How much work and travel each person has between two instants, beside the
 * hours they work. Time counted twice on the clock is counted once here, and a
 * shift that runs over the edge of the range counts for the part inside it.
 */
export const plannedTime = (input: {
  events: readonly NessieCalendarEvent[]
  people: readonly Pick<ScheduleCheckPerson, 'userId' | 'workingHours' | 'timeOff'>[]
  from: Date
  to: Date
}): PlannedTime[] => {
  const range: TimeInterval = { start: input.from, end: input.to }
  const everyone = input.people.map((person) => person.userId)
  const within = (event: NessieCalendarEvent): TimeInterval[] =>
    intersectIntervals([[{ start: new Date(event.start), end: new Date(event.end) }], [range]])
  return input.people.map((person) => {
    const on = input.events.filter((event) => !event.away && !event.allDay
      && peopleOnEvent(event, everyone).includes(person.userId) && !hasDeclined(event, person.userId))
    const shifts = on.filter((event) => event.kind === 'shift')
    const breaks = shifts.reduce((total, event) => total
      + (Date.parse(event.start) >= input.from.getTime() && Date.parse(event.start) < input.to.getTime()
        ? event.breakMinutes ?? 0 : 0), 0)
    const off = person.timeOff.map((stretch) => ({ start: new Date(stretch.start), end: new Date(stretch.end) }))
    return {
      userId: person.userId,
      workMinutes: Math.max(0, minutesIn(shifts.flatMap(within)) - breaks),
      travelMinutes: minutesIn(on.filter((event) => event.kind === 'journey').flatMap(within)),
      hoursMinutes: person.workingHours
        ? minutesIn(subtractIntervals(workingIntervals(person.workingHours, input.from, input.to), off)) : null,
    }
  })
}
