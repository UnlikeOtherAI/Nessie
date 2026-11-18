import type { PersonColour, TeamCalendarItem, TeamCalendarPerson, TeamCalendarWeek } from '@nessie/schemas'

/**
 * The family's week laid out for drawing: which entries fall on which local
 * day, whose colour each takes, and which of one person's timed entries
 * overlap. Pure, so the page's states are tested without a browser.
 */

export const DAY_MS = 24 * 60 * 60 * 1000

/** Midnight at the start of the local Monday of `date`'s week. */
export const startOfWeek = (date: Date): Date => {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const weekday = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - weekday)
  return start
}

export const addDays = (date: Date, days: number): Date => {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** A local calendar date as `YYYY-MM-DD`. */
export const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export const weekDays = (start: Date): Date[] => Array.from({ length: 7 }, (_, index) => addDays(start, index))

/** The family's own colours, given in turn to people who chose none. */
export const ROTATION_COLOURS = ['blue', 'pink', 'green', 'sun'] as const satisfies readonly PersonColour[]
export type { PersonColour }

/**
 * Each person's colour: the one they chose (`person.colour`), or else the
 * family's colours in turn, the reader first, skipping colours somebody chose
 * while any are left.
 */
export const personColours = (
  people: readonly Pick<TeamCalendarPerson, 'userId' | 'colour'>[],
): Map<string, PersonColour> => {
  const chosen = new Set(people.flatMap((person) => (person.colour ? [person.colour] : [])))
  const free = ROTATION_COLOURS.filter((colour) => !chosen.has(colour))
  const rotation: readonly PersonColour[] = free.length > 0 ? free : ROTATION_COLOURS
  let next = 0
  return new Map(people.map((person) => [
    person.userId,
    person.colour ?? rotation[next++ % rotation.length]!,
  ]))
}

/** Each person on the week with the colour they are drawn in, as an entry names its owner. */
export const entryPeopleOf = (
  people: readonly Pick<TeamCalendarPerson, 'userId' | 'colour' | 'displayName'>[],
): Map<string, { userId: string; displayName: string | null; colour: PersonColour }> => {
  const colours = personColours(people)
  return new Map(people.map((person) => [
    person.userId, { userId: person.userId, displayName: person.displayName, colour: colours.get(person.userId)! },
  ]))
}

export type WeekEntry = {
  key: string
  kind: 'event' | 'item'
  /** The person it belongs to; null for an item for the whole family. */
  userId: string | null
  allDay: boolean
  /** Instants for a timed entry; the day's own bounds for an all-day one. */
  start: Date
  end: Date
  /** Absent for a busy block: the reader may know only the time. */
  title?: string
  location?: string
  done?: boolean
  /** Overlaps another timed entry of the same person. */
  clash: boolean
}

export type WeekDay = { date: Date; key: string; entries: WeekEntry[]; clashes: number }

const localDate = (value: string): Date => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year!, month! - 1, day!)
}

const eventEntries = (person: TeamCalendarPerson): WeekEntry[] => person.events.map((event) => {
  const start = event.allDay ? localDate(event.start) : new Date(event.start)
  const end = event.allDay ? localDate(event.end) : new Date(event.end)
  return {
    key: `${person.userId}:${event.id}`,
    kind: 'event',
    userId: person.userId,
    allDay: event.allDay,
    start,
    end: end > start ? end : new Date(start.getTime() + (event.allDay ? DAY_MS : 0)),
    ...(event.title !== undefined ? { title: event.title } : {}),
    ...(event.location ? { location: event.location } : {}),
    clash: false,
  }
})

/**
 * A dated item is a point in time; at local midnight it is a day's item rather
 * than an appointment at 00:00, which is how the family adds one without a time.
 */
const itemEntry = (item: TeamCalendarItem, memberIds: ReadonlySet<string>): WeekEntry => {
  const due = new Date(item.due)
  const allDay = due.getHours() === 0 && due.getMinutes() === 0
  const dayStart = new Date(due.getFullYear(), due.getMonth(), due.getDate())
  return {
    key: `item:${item.id}`,
    kind: 'item',
    userId: item.assigneeUserId && memberIds.has(item.assigneeUserId) ? item.assigneeUserId : null,
    allDay,
    start: allDay ? dayStart : due,
    end: allDay ? new Date(dayStart.getTime() + DAY_MS) : due,
    title: item.title,
    done: item.done,
    clash: false,
  }
}

const overlaps = (left: WeekEntry, right: WeekEntry): boolean =>
  !left.allDay && !right.allDay && left.start < right.end && right.start < left.end

/** Mark every timed event of a person that overlaps another of theirs. */
const markClashes = (entries: WeekEntry[]): void => {
  const events = entries.filter((entry) => entry.kind === 'event' && !entry.allDay)
  for (const [index, entry] of events.entries()) {
    for (const other of events.slice(index + 1)) {
      if (entry.userId === other.userId && overlaps(entry, other)) {
        entry.clash = true
        other.clash = true
      }
    }
  }
}

const touches = (entry: WeekEntry, dayStart: Date): boolean => {
  const dayEnd = new Date(dayStart.getTime() + DAY_MS)
  // A point-in-time item belongs to the day it is due on.
  if (entry.start.getTime() === entry.end.getTime()) return entry.start >= dayStart && entry.start < dayEnd
  return entry.start < dayEnd && entry.end > dayStart
}

const byTime = (left: WeekEntry, right: WeekEntry): number =>
  Number(right.allDay) - Number(left.allDay) || left.start.getTime() - right.start.getTime()

export const layoutWeek = (week: TeamCalendarWeek | undefined, days: readonly Date[]): WeekDay[] => {
  const memberIds = new Set((week?.people ?? []).map((person) => person.userId))
  const entries = [
    ...(week?.people ?? []).flatMap(eventEntries),
    ...(week?.items ?? []).map((item) => itemEntry(item, memberIds)),
  ]
  markClashes(entries)
  return days.map((date) => {
    const dayEntries = entries.filter((entry) => touches(entry, date)).sort(byTime)
    return {
      date,
      key: dayKey(date),
      entries: dayEntries,
      clashes: dayEntries.filter((entry) => entry.clash).length,
    }
  })
}

/** What one quiet line says about a person, or null when their week is drawn. */
export type PersonLine = 'notConnected' | 'hidden' | 'unavailable' | 'needsPermission' | null

export const personLine = (person: TeamCalendarPerson): PersonLine => {
  switch (person.calendar) {
    case 'connected': return null
    case 'hidden': return 'hidden'
    case 'unavailable': return 'unavailable'
    case 'needs_permission': return 'needsPermission'
    case 'not_connected': return 'notConnected'
  }
}

/** A local day and optional time as the instant it names; no time is local midnight. */
export const dueInstant = (day: string, time: string): Date | null => {
  const [year, month, date] = day.split('-').map(Number)
  const [hours, minutes] = time ? time.split(':').map(Number) : [0, 0]
  if (!year || !month || !date) return null
  const due = new Date(year, month - 1, date, hours ?? 0, minutes ?? 0)
  return Number.isNaN(due.getTime()) ? null : due
}
