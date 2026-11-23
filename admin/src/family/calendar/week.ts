import type { TeamCalendarItem, TeamCalendarPerson, TeamCalendarWeek } from '@nessie/schemas'

import { DAY_MS, dayKey, localDate } from '../../components/features/team-calendar/days'

/**
 * The family's week laid out for drawing: which entries fall on which local
 * day and which of one person's timed entries overlap. Pure, so the page's
 * states are tested without a browser. Days and people's colours are the
 * shared ones in `components/features/team-calendar/days`.
 */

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
