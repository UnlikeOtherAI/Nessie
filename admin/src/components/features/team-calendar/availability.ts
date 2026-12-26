import {
  busyIntervalsOf, mergeIntervals, subtractIntervals, workingIntervals, zoneOffsetMinutes,
  type CalendarVisibility, type GuestReply, type NessieCalendar, type NessieCalendarEvent, type TeamCalendarEvent,
  type TeamCalendarPerson, type TimeInterval,
} from '@nessie/schemas'

import { addDays, localDate } from './days'

/**
 * Who is free, laid out for drawing: one lane per person, time across
 * (docs/standards/team-calendar.md → "the Calendar page"). A lane covers one
 * or more local days, each showing the same hours side by side, and a block is
 * a position inside it. Pure, so every state is tested without a browser.
 *
 * A calendar that cannot be read is never an empty lane: `state` says why
 * nothing is drawn, and the page says it in words.
 */

/** The hours every day shows before any event widens them. */
export const DEFAULT_VISIBLE_HOURS = { from: 7, to: 20 } as const
export type VisibleHours = { from: number; to: number }

export type LaneBlock = {
  key: string
  /** The event's own id in the answer. */
  id: string
  /** The event kept in Nessie it is, where the reader may open it. */
  eventId?: string
  /**
   * `busy` is an event; `free` is time its owner marked free (drawn, never
   * busy); `away` is time off, here or out of office at the provider.
   */
  kind: 'busy' | 'free' | 'away'
  /** Position in the lane, in percent of its width. */
  left: number
  width: number
  allDay: boolean
  /** The whole stretch's own times, whichever days it is clipped to. */
  start: Date
  end: Date
  /** Absent for a busy block: the reader may know only the time. */
  title?: string
  /** Which way a shift's journey goes: it is named after its shift. */
  leg?: 'there' | 'back'
  location?: string
  /** Who it is with, where its owner shows guests. */
  guests?: string[]
  moreGuests?: number
  /** The same on every row's block of one meeting; absent when only this row shows it. */
  meeting?: string
  /** What each guest answered, in the order of `guests`. */
  guestReplies?: GuestReply[]
  /** Held online: it has a video link. */
  online?: true
  /** For an event of a calendar kept in Nessie: the teammates it names, or everyone. */
  people?: string[]
  everyone?: true
}

/** A stretch of the lane outside the person's working hours. */
export type LaneShade = { key: string; left: number; width: number }

/** Why a lane draws its blocks, or does not. */
export type LaneState = 'shown' | 'hidden' | 'unavailable' | 'not_connected' | 'needs_permission'

/** The words for a lane that cannot be drawn. */
export const LANE_REASONS = {
  hidden: 'row.hidden',
  needs_permission: 'row.needsPermission',
  not_connected: 'row.notConnected',
  unavailable: 'row.unavailable',
} as const satisfies Record<Exclude<LaneState, 'shown'>, string>

export type AvailabilityRow = {
  userId: string
  displayName: string | null
  self: boolean
  sharing: CalendarVisibility
  state: LaneState
  blocks: LaneBlock[]
  shades: LaneShade[]
  /** The person's time zone, when they set working hours in one. */
  timeZone: string | null
}

const laneStateOf = (person: TeamCalendarPerson): LaneState =>
  person.calendar === 'connected' ? 'shown' : person.calendar

/** A timed or all-day event as local instants; an all-day one runs midnight to midnight. */
export const eventInterval = (event: TeamCalendarEvent): TimeInterval => {
  const start = event.allDay ? localDate(event.start) : new Date(event.start)
  const end = event.allDay ? localDate(event.end) : new Date(event.end)
  return { start, end: end > start ? end : event.allDay ? addDays(start, 1) : start }
}

const hourOf = (day: Date, hour: number): Date =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour)

/**
 * The hours the lanes show: the default working day, widened to the hour so
 * no timed event of these people on these days falls outside it. All-day
 * events fill whatever is shown and widen nothing.
 */
export const visibleHoursFor = (people: readonly TeamCalendarPerson[], days: readonly Date[]): VisibleHours => {
  let from: number = DEFAULT_VISIBLE_HOURS.from
  let to: number = DEFAULT_VISIBLE_HOURS.to
  for (const person of people) {
    for (const event of person.events) {
      if (event.allDay) continue
      const { start, end } = eventInterval(event)
      for (const day of days) {
        const dayStart = hourOf(day, 0)
        const dayEnd = hourOf(day, 24)
        if (!(start < dayEnd && end > dayStart)) continue
        from = Math.min(from, start <= dayStart ? 0 : start.getHours())
        to = Math.max(to, end >= dayEnd ? 24 : end.getHours() + (end.getMinutes() > 0 || end.getSeconds() > 0 ? 1 : 0))
      }
    }
  }
  return { from, to }
}

type Stretch = TimeInterval
  & Pick<LaneBlock, 'kind' | 'allDay' | 'title' | 'leg' | 'location' | 'guests' | 'moreGuests' | 'meeting' | 'guestReplies'
    | 'online' | 'people' | 'everyone' | 'eventId'> & { id: string }

const stretchesOf = (person: TeamCalendarPerson): Stretch[] => [
  ...person.events.map((event): Stretch => ({
    ...eventInterval(event),
    id: event.id,
    kind: event.away ? 'away' : event.free ? 'free' : 'busy',
    allDay: event.allDay,
    ...(event.title !== undefined ? { title: event.title } : {}),
    ...(event.leg ? { leg: event.leg } : {}),
    ...(event.location ? { location: event.location } : {}),
    ...(event.guests ? { guests: event.guests } : {}),
    ...(event.moreGuests ? { moreGuests: event.moreGuests } : {}),
    ...(event.meeting ? { meeting: event.meeting } : {}),
    ...(event.guestReplies ? { guestReplies: event.guestReplies } : {}),
    ...(event.online ? { online: true as const } : {}),
    ...(event.people ? { people: event.people } : {}),
    ...(event.everyone ? { everyone: true as const } : {}),
    ...(event.eventId ? { eventId: event.eventId } : {}),
  })),
  // Time off entered here: away, with nothing more said.
  ...person.timeOff.map((entry, index): Stretch => ({
    start: new Date(entry.start), end: new Date(entry.end), id: `off${index}`, kind: 'away', allDay: false,
  })),
]

/** Each day's shown window, with where it sits in the lane. */
const windowsOf = (days: readonly Date[], hours: VisibleHours) => {
  const slot = 100 / days.length
  return days.map((day, index) => {
    const start = hourOf(day, hours.from)
    const end = hourOf(day, hours.to)
    const span = end.getTime() - start.getTime()
    return {
      day, index, start, end,
      position: (from: Date, until: Date) => ({
        left: (index + (from.getTime() - start.getTime()) / span) * slot,
        width: ((until.getTime() - from.getTime()) / span) * slot,
      }),
    }
  })
}

const blocksOf = (person: TeamCalendarPerson, days: readonly Date[], hours: VisibleHours): LaneBlock[] => {
  const blocks: LaneBlock[] = []
  for (const stretch of stretchesOf(person)) {
    for (const window of windowsOf(days, hours)) {
      // An all-day event fills each of its days, whatever hours are shown.
      const from = stretch.allDay
        ? (stretch.start < hourOf(window.day, 24) && stretch.end > hourOf(window.day, 0) ? window.start : null)
        : stretch.start < window.end && stretch.end > window.start
          ? new Date(Math.max(stretch.start.getTime(), window.start.getTime())) : null
      if (!from) continue
      const until = stretch.allDay ? window.end : new Date(Math.min(stretch.end.getTime(), window.end.getTime()))
      blocks.push({ ...stretch, key: `${person.userId}:${stretch.id}:${window.index}`, ...window.position(from, until) })
    }
  }
  // All-day and away first, so a timed event is drawn over the day it sits in.
  const layer = (block: LaneBlock) => (block.allDay ? 0 : block.kind === 'away' ? 1 : 2)
  return blocks.sort((left, right) => layer(left) - layer(right) || left.left - right.left)
}

/** The parts of each shown day that fall outside the person's working hours. */
const shadesOf = (person: TeamCalendarPerson, days: readonly Date[], hours: VisibleHours): LaneShade[] => {
  const working = person.workingHours
  if (!working) return []
  return windowsOf(days, hours).flatMap((window) =>
    subtractIntervals([{ start: window.start, end: window.end }], workingIntervals(working, window.start, window.end))
      .map((off, index) => ({ key: `${person.userId}:shade:${window.index}:${index}`, ...window.position(off.start, off.end) })))
}

/** One lane per person, in the order the read gave them (the reader first). */
export const layoutAvailability = (
  people: readonly TeamCalendarPerson[],
  days: readonly Date[],
  hours: VisibleHours,
): AvailabilityRow[] => people.map((person) => {
  const state = laneStateOf(person)
  return {
    userId: person.userId,
    displayName: person.displayName,
    self: person.self,
    sharing: person.sharing,
    state,
    // Time off, working hours and what is planned in Nessie are drawn whatever
    // the lane says of the person's own calendar: the read sends nothing it may not.
    blocks: blocksOf(person, days, hours),
    shades: shadesOf(person, days, hours),
    timeZone: person.workingHours?.timeZone ?? null,
  }
})

/**
 * The other people on screen in a block's meeting, in row order. A meeting is
 * on each guest's calendar, so one meeting is a block on several rows.
 */
export const othersInMeeting = (
  rows: readonly AvailabilityRow[], block: Pick<LaneBlock, 'meeting'>, userId: string,
): AvailabilityRow[] => (block.meeting === undefined ? [] : rows.filter((row) =>
  row.userId !== userId && row.blocks.some((other) => other.meeting === block.meeting)))

/** A team's or a project's calendar kept in Nessie, as a lane of its own above the people. */
export type CalendarLane = {
  calendar: NessieCalendar
  blocks: { key: string; left: number; width: number; event: NessieCalendarEvent }[]
}

/** Each shared calendar's events, each as the parts of it the shown hours hold. A person's own is on their row. */
export const layoutCalendars = (
  calendars: readonly NessieCalendar[], days: readonly Date[], hours: VisibleHours,
): CalendarLane[] => calendars.filter((calendar) => calendar.kind !== 'person').map((calendar) => ({
  calendar,
  blocks: calendar.events.flatMap((event) => {
    const start = new Date(event.start)
    const end = new Date(event.end)
    return windowsOf(days, hours).flatMap((window) => {
      if (!(start < window.end && end > window.start)) return []
      const from = new Date(Math.max(start.getTime(), window.start.getTime()))
      const until = new Date(Math.min(end.getTime(), window.end.getTime()))
      return [{ key: `${event.id}:${window.index}`, event, ...window.position(from, until) }]
    })
  }),
}))

/** A stretch when everyone who can be checked is free, placed in the lane. */
export type FreeSlotBlock = { key: string; left: number; width: number; start: Date; end: Date }

/** Each free stretch as the parts of it the shown hours hold, a day at a time. */
export const layoutFreeSlots = (
  slots: readonly TimeInterval[], days: readonly Date[], hours: VisibleHours,
): FreeSlotBlock[] => slots.flatMap((slot, slotIndex) => windowsOf(days, hours).flatMap((window) => {
  if (!(slot.start < window.end && slot.end > window.start)) return []
  const from = new Date(Math.max(slot.start.getTime(), window.start.getTime()))
  const until = new Date(Math.min(slot.end.getTime(), window.end.getTime()))
  return [{ key: `free:${slotIndex}:${window.index}`, start: from, end: until, ...window.position(from, until) }]
}))

/** Where `now` falls in the lane, in percent; null when it is outside what is shown. */
export const nowPosition = (now: Date, days: readonly Date[], hours: VisibleHours): number | null => {
  const window = windowsOf(days, hours).find((entry) => now >= entry.start && now < entry.end)
  if (!window) return null
  const elapsed = window.position(window.start, now)
  return elapsed.left + elapsed.width
}

/**
 * What a person is doing at `now`, as far as the reader may know: away, busy,
 * outside their working hours, or free, each until a time where one is known.
 * A person whose calendar is not shown is away or busy while their time off or
 * a plan kept in Nessie says so, and otherwise null, because not knowing is
 * never "free".
 */
export type PersonNow =
  | { kind: 'away'; until: Date }
  | { kind: 'busy'; until: Date }
  | { kind: 'off'; until: Date | null }
  | { kind: 'free'; until: Date | null }

const DAY_MS = 24 * 60 * 60 * 1000

/** The end of the unbroken run of `intervals` that covers `now`; null when none does. */
const coveredUntil = (intervals: readonly TimeInterval[], now: Date): Date | null =>
  mergeIntervals(intervals).find((interval) => interval.start <= now && interval.end > now)?.end ?? null

export const personNow = (person: TeamCalendarPerson, now: Date): PersonNow | null => {
  const timeOff = person.timeOff.map((entry) => ({ start: new Date(entry.start), end: new Date(entry.end) }))
  if (person.calendar !== 'connected') {
    // Being off or on a shift is known without their calendar; being free never is.
    const offUntil = coveredUntil(timeOff, now)
    const takenUntil = coveredUntil(busyIntervalsOf(person, localDate), now)
    return offUntil ? { kind: 'away', until: offUntil } : takenUntil ? { kind: 'busy', until: takenUntil } : null
  }
  const awayUntil = coveredUntil([...person.events.filter((event) => event.away).map(eventInterval), ...timeOff], now)
  if (awayUntil) return { kind: 'away', until: awayUntil }
  // Back-to-back and overlapping meetings are one stretch of busy time.
  const busy = busyIntervalsOf(person, localDate)
  const busyUntil = coveredUntil(busy, now)
  if (busyUntil) return { kind: 'busy', until: busyUntil }
  const dayEnd = hourOf(now, 24)
  const working = person.workingHours
  if (working) {
    // The week ahead holds the next working day, whichever days the person works.
    const ahead = workingIntervals(working, now, new Date(now.getTime() + 8 * DAY_MS))
    const current = ahead.find((interval) => interval.start <= now)
    if (!current) return { kind: 'off', until: ahead[0]?.start ?? null }
    const next = mergeIntervals(busy).find((interval) => interval.start > now && interval.start < current.end)
    return { kind: 'free', until: next ? next.start : current.end }
  }
  const next = mergeIntervals(busy).find((interval) => interval.start > now && interval.start < dayEnd)
  return { kind: 'free', until: next ? next.start : null }
}

/**
 * How far a person's clock is from the reader's at `now`, in hours: positive
 * when theirs is ahead. Null when they set no zone, or it reads the same.
 */
export const clockDifferenceHours = (timeZone: string | null, now: Date): number | null => {
  if (!timeZone) return null
  const minutes = zoneOffsetMinutes(now, timeZone) + now.getTimezoneOffset()
  return minutes === 0 ? null : minutes / 60
}

/** A zone's place as people say it: the city of `Europe/London`, `America/New_York`. */
export const zonePlace = (timeZone: string): string => (timeZone.split('/').pop() ?? timeZone).replace(/_/gu, ' ')
