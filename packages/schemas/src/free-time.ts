import type { TeamCalendarEvent, TeamCalendarPerson } from './team-calendar.js'
import { workingIntervals, type TimeInterval, type WorkingHours } from './working-hours.js'

/**
 * When a group of people is free together, worked out from the team's week
 * as the reader may see it (docs/standards/team-calendar.md → "A meeting for
 * a group"). One function for the Calendar page, the API and the agent tool,
 * so all three give the same answer.
 *
 * It never counts not knowing as free: a person whose calendar is hidden,
 * unreadable or not connected is left out of the answer and named in
 * `unknown`, for the caller to say so.
 */

/** A timed or all-day event as instants; an all-day one runs between its UTC dates. */
const instantsOf = (event: TeamCalendarEvent, allDay: (date: string) => Date): TimeInterval => {
  const start = event.allDay ? allDay(event.start) : new Date(event.start)
  const end = event.allDay ? allDay(event.end) : new Date(event.end)
  return { start, end }
}

/** The stretches a person cannot meet in: busy events (not ones marked free) and time off. */
export const busyIntervalsOf = (
  person: Pick<TeamCalendarPerson, 'events' | 'timeOff'>,
  /** Midnight of an all-day event's date, in whichever zone the caller draws days in. */
  allDay: (date: string) => Date = (date) => new Date(`${date.slice(0, 10)}T00:00:00Z`),
): TimeInterval[] => [
  ...person.events.filter((event) => !event.free).map((event) => instantsOf(event, allDay)),
  ...person.timeOff.map((entry) => ({ start: new Date(entry.start), end: new Date(entry.end) })),
].filter((interval) => interval.end > interval.start)

/** Sorted, with overlapping and touching stretches made one. */
export const mergeIntervals = (intervals: readonly TimeInterval[]): TimeInterval[] => {
  const sorted = [...intervals].sort((left, right) => left.start.getTime() - right.start.getTime())
  const merged: TimeInterval[] = []
  for (const interval of sorted) {
    const last = merged[merged.length - 1]
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end
    } else {
      merged.push({ start: interval.start, end: interval.end })
    }
  }
  return merged
}

/** What is left of `within` once every stretch of `taken` is removed. */
export const subtractIntervals = (
  within: readonly TimeInterval[], taken: readonly TimeInterval[],
): TimeInterval[] => {
  const blocked = mergeIntervals(taken)
  const left: TimeInterval[] = []
  for (const interval of mergeIntervals(within)) {
    let cursor = interval.start
    for (const block of blocked) {
      if (block.end <= cursor) continue
      if (block.start >= interval.end) break
      if (block.start > cursor) left.push({ start: cursor, end: block.start })
      if (block.end > cursor) cursor = block.end
    }
    if (cursor < interval.end) left.push({ start: cursor, end: interval.end })
  }
  return left
}

/** The stretches that lie in every one of the lists. */
export const intersectIntervals = (lists: readonly (readonly TimeInterval[])[]): TimeInterval[] => {
  if (lists.length === 0) return []
  return lists.slice(1).reduce<TimeInterval[]>((common, list) => {
    const merged = mergeIntervals(list)
    const next: TimeInterval[] = []
    for (const left of common) {
      for (const right of merged) {
        const start = left.start > right.start ? left.start : right.start
        const end = left.end < right.end ? left.end : right.end
        if (end > start) next.push({ start, end })
      }
    }
    return next
  }, mergeIntervals(lists[0]!))
}

export type CommonFreeTime = {
  /** Stretches at least as long as asked for, when everyone who can be checked is working and free. */
  slots: TimeInterval[]
  /** The people the answer is about: their calendars are shown to the reader. */
  checked: string[]
  /** People whose calendars cannot be seen: never counted as free. */
  unknown: string[]
  /** Checked people with no working hours of their own; the fallback hours stood in for them. */
  hoursNotSet: string[]
}

/** The most slots one answer returns: the earliest ones. */
export const FREE_TIME_MAX_SLOTS = 50

/**
 * When everybody in `people` who can be checked is inside their working hours
 * and has nothing on, between `from` and `to`, for at least `minutes`.
 *
 * `fallbackHours` stand in for a person who set no hours (the organiser's
 * own, usually); with none, such a person is treated as working at any hour.
 */
export const findCommonFreeTime = (input: {
  people: readonly TeamCalendarPerson[]
  from: Date
  to: Date
  minutes: number
  fallbackHours?: WorkingHours | null
  allDay?: (date: string) => Date
}): CommonFreeTime => {
  const range: TimeInterval = { start: input.from, end: input.to }
  const known = input.people.filter((person) => person.calendar === 'connected')
  const answer: CommonFreeTime = {
    slots: [],
    checked: known.map((person) => person.userId),
    unknown: input.people.filter((person) => person.calendar !== 'connected').map((person) => person.userId),
    hoursNotSet: known.filter((person) => !person.workingHours).map((person) => person.userId),
  }
  if (known.length === 0 || !(input.to > input.from) || !(input.minutes > 0)) return answer
  const free = known.map((person) => {
    const hours = person.workingHours ?? input.fallbackHours ?? null
    const working = hours ? workingIntervals(hours, input.from, input.to) : [range]
    return subtractIntervals(working, busyIntervalsOf(person, input.allDay))
  })
  const needed = input.minutes * 60_000
  answer.slots = intersectIntervals(free)
    .filter((slot) => slot.end.getTime() - slot.start.getTime() >= needed)
    .slice(0, FREE_TIME_MAX_SLOTS)
  return answer
}

/**
 * `findCommonFreeTime` as a program reads it (an agent's tool, a paired
 * agent's): instants as text, and who was and was not counted. The reader's
 * own hours stand in for a person who set none.
 */
export const commonFreeTimeAnswer = (
  people: readonly TeamCalendarPerson[],
  range: { from: Date; to: Date; minutes: number },
) => {
  const free = findCommonFreeTime({
    people, ...range, fallbackHours: people.find((person) => person.self)?.workingHours ?? null,
  })
  return {
    slots: free.slots.map((slot) => ({ start: slot.start.toISOString(), end: slot.end.toISOString() })),
    checked: free.checked,
    // Not counted as free: their calendars are hidden, unreadable or not connected.
    unknown: free.unknown,
    hoursNotSet: free.hoursNotSet,
  }
}
