import type {
  NessieCalendar, NessieCalendarEvent, NessieEventWrite, TeamCalendarItem, TeamCalendarPerson, TeamCalendarWeek,
} from '@nessie/schemas'

import {
  addDays, DAY_MS, dayKey, dayOfKey, entryPeopleOf, localDate, type PersonColour,
} from '../../components/features/team-calendar/days'

/**
 * The family's week laid out for drawing: which entries fall on which local
 * day and which of one person's timed entries overlap. Pure, so the page's
 * states are tested without a browser. Days and people's colours are the
 * shared ones in `components/features/team-calendar/days`.
 */

export type WeekEntry = {
  key: string
  /**
   * `event`: on a person's connected calendar. `entry`: on a calendar kept in
   * Nessie, which the family adds to and changes here. `item`: a dated to-do.
   */
  kind: 'event' | 'entry' | 'item'
  /** The one person it belongs to; null when it is for several people or the whole family. */
  userId: string | null
  /** Everyone it is for, when that is more than one person and not the whole family. */
  people?: readonly string[]
  /** The entry as the calendar holds it, for opening and changing it. */
  source?: { calendar: NessieCalendar; event: NessieCalendarEvent }
  allDay: boolean
  /** Instants for a timed entry; the day's own bounds for an all-day one. */
  start: Date
  end: Date
  /** Absent for a busy block: the reader may know only the time. */
  title?: string
  location?: string
  done?: boolean
  /** Overlaps another timed entry of a person it is for. */
  clash: boolean
}

export type WeekDay = { date: Date; key: string; entries: WeekEntry[]; clashes: number }

/** A person of the family as the calendar draws them: by name, in their colour. */
export type FamilyPerson = { userId: string; displayName: string | null; colour: PersonColour; self: boolean }

/**
 * The family's people, each in a colour that is the same on everybody's
 * screen. A person who chose none takes the family's colours in turn in a
 * fixed order (their id), not "the reader first" as a work team does: Tom is
 * then the same colour on the kitchen tablet and on his mother's phone.
 */
export const familyPeopleOf = (
  roster: readonly { userId: string; displayName: string | null; colour: PersonColour | null; self?: boolean }[],
): Map<string, FamilyPerson> => entryPeopleOf([...roster].sort((left, right) => {
  if (left.userId === right.userId) return 0
  return left.userId < right.userId ? -1 : 1
}))

/** The people an entry names; none when it is the whole family's. */
export const entryPeople = (entry: WeekEntry): readonly string[] =>
  entry.userId ? [entry.userId] : entry.people ?? []

/**
 * What a person shares of their own time. The server also puts each entry of a
 * calendar kept in Nessie on the row of everybody it names; one whose calendar
 * is in the same answer (`kept`) is drawn from there, once and whole.
 */
const eventEntries = (
  person: TeamCalendarPerson, kept: ReadonlySet<string>,
): WeekEntry[] => person.events.filter((event) => !kept.has(event.eventId ?? event.id)).map((event) => {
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
 * An entry of a calendar kept in Nessie. A person's own calendar is theirs;
 * the family's names the people an entry is for, or everyone.
 */
const calendarEntries = (
  calendar: NessieCalendar, selfId: string | null, memberIds: ReadonlySet<string>,
): WeekEntry[] =>
  calendar.events.map((event) => {
    const start = new Date(event.start)
    const end = new Date(event.end)
    const people = calendar.kind === 'person'
      ? (calendar.mine && selfId ? [selfId] : [])
      : event.everyone ? [] : event.attendees.filter((id) => memberIds.has(id))
    return {
      key: `entry:${event.id}`,
      kind: 'entry',
      userId: people.length === 1 ? people[0]! : null,
      ...(people.length > 1 ? { people } : {}),
      allDay: event.allDay,
      start,
      end: end > start ? end : new Date(start.getTime() + (event.allDay ? DAY_MS : 0)),
      title: event.title,
      ...(event.location ? { location: event.location } : {}),
      source: { calendar, event },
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

/** Two timed entries at once for the same person. A to-do and a whole day never clash. */
export type Clash = { userId: string; first: WeekEntry; second: WeekEntry; start: Date; end: Date }

/**
 * Every pair of timed entries that overlap for a person both name, earliest
 * first. An entry for the whole family names nobody, so it never clashes: it
 * would mark every evening the family spends together.
 */
export const clashesOf = (entries: readonly WeekEntry[]): Clash[] => {
  const timed = entries.filter((entry) => entry.kind !== 'item' && !entry.allDay && entryPeople(entry).length > 0)
  const found: Clash[] = []
  for (const [index, first] of timed.entries()) {
    for (const second of timed.slice(index + 1)) {
      if (!overlaps(first, second)) continue
      for (const userId of entryPeople(first)) {
        if (!entryPeople(second).includes(userId)) continue
        found.push({
          end: first.end < second.end ? first.end : second.end,
          first,
          second,
          start: first.start > second.start ? first.start : second.start,
          userId,
        })
      }
    }
  }
  return found.sort((left, right) => left.start.getTime() - right.start.getTime())
}

const markClashes = (entries: WeekEntry[]): void => {
  for (const clash of clashesOf(entries)) {
    clash.first.clash = true
    clash.second.clash = true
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
  // The roster names everybody; the people read are a part of it, and all of an older answer.
  const members = [...(week?.roster ?? []), ...(week?.people ?? [])]
  const memberIds = new Set(members.map((person) => person.userId))
  const selfId = members.find((person) => person.self)?.userId ?? null
  const kept = new Set((week?.calendars ?? []).flatMap((calendar) => calendar.events.map((event) => event.id)))
  const entries = [
    ...(week?.people ?? []).flatMap((person) => eventEntries(person, kept)),
    ...(week?.calendars ?? []).flatMap((calendar) => calendarEntries(calendar, selfId, memberIds)),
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

/** One person's week: what is theirs, what they share, and the whole family's. Null is everyone's. */
export const dayFor = (day: WeekDay, userId: string | null): WeekDay => {
  if (!userId) return day
  const entries = day.entries.filter((entry) => entryIsFor(entry, userId))
  return { ...day, clashes: entries.filter((entry) => entry.clash).length, entries }
}

/** Who has something on a day, for its dots: each person once, `family` for the whole family's. */
export const dayPeople = (day: WeekDay): string[] => {
  const seen = new Set<string>()
  for (const entry of day.entries) {
    const people = entryPeople(entry)
    for (const person of people.length ? people : ['family']) seen.add(person)
  }
  return [...seen]
}

/** Where a timed entry stands in a day, in minutes from its midnight; a day it only passes through is filled. */
export const minutesOf = (entry: Pick<WeekEntry, 'end' | 'start'>, day: Date): { start: number; end: number } => {
  const next = addDays(day, 1)
  const clock = (date: Date): number => date.getHours() * 60 + date.getMinutes()
  return { end: entry.end >= next ? 24 * 60 : clock(entry.end), start: entry.start < day ? 0 : clock(entry.start) }
}

/**
 * What the week on screen covers besides the family's own calendar: the
 * people whose connected calendar is drawn, and those whose calendar could not
 * be read. A quiet week is then never mistaken for everybody's whole week.
 */
export const coverageOf = (
  week: Pick<TeamCalendarWeek, 'people'> | undefined,
): { connected: TeamCalendarPerson[]; failing: TeamCalendarPerson[] } => ({
  connected: (week?.people ?? []).filter((person) => person.calendar === 'connected'),
  failing: (week?.people ?? []).filter((person) => person.calendar === 'unavailable'),
})

/** The first of the seven days to show so that `day` is among them; unchanged when it already is. */
export const rangeStartFor = (start: Date, day: Date): Date =>
  (day >= start && day < addDays(start, 7) ? start : day)

/** The part of the day an instant falls in, as a young child is told it: a sun or a moon. */
export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night'

export const dayPartOf = (date: Date): DayPart => {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 17) return 'afternoon'
  if (hour >= 17 && hour < 20) return 'evening'
  return 'night'
}

/**
 * A young child's day, in order: what lasts the whole day, what is on now,
 * what is next and what comes later. What is over is left out, and so is a
 * to-do, which Home already lists as a job.
 */
export type YoungMoment = { entry: WeekEntry; when: 'allDay' | 'now' | 'next' | 'later' }

export const youngMoments = (entries: readonly WeekEntry[], now: Date): YoungMoment[] => {
  const moments: YoungMoment[] = []
  let nextGiven = false
  for (const entry of entries) {
    if (entry.kind === 'item') continue
    if (entry.allDay) { moments.push({ entry, when: 'allDay' }); continue }
    if (entry.end <= now) continue
    if (entry.start <= now) { moments.push({ entry, when: 'now' }); continue }
    moments.push({ entry, when: nextGiven ? 'later' : 'next' })
    nextGiven = true
  }
  return moments
}

/** Whether pressing an entry shows more than its row already says. */
export const entryOpens = (entry: WeekEntry): boolean =>
  entry.kind === 'entry' || (entry.kind === 'event' && entry.title !== undefined)

/** Whether an entry is for this person: theirs alone, one of several, or the whole family's. */
export const entryIsFor = (entry: WeekEntry, userId: string): boolean =>
  entry.userId === userId || (entry.userId === null && (!entry.people || entry.people.includes(userId)))

/**
 * The calendar the family adds to: the team's oldest calendar kept in Nessie
 * that the reader may change (the server lists them oldest first). Null until
 * the family has one; the first entry anybody adds makes it.
 */
export const familyCalendarOf = (week: Pick<TeamCalendarWeek, 'calendars'> | undefined): NessieCalendar | null =>
  week?.calendars.find((calendar) => calendar.kind === 'team' && calendar.canChange) ?? null

/** What the entry form holds: local days and times as their fields write them. */
export type EntryDraft = {
  title: string
  day: string
  /** Empty when it ends on the day it starts (or, for a time past midnight, the morning after). */
  lastDay: string
  /** Empty for the whole day. */
  start: string
  end: string
  location: string
  notes: string
  /** Empty for everyone. */
  people: readonly string[]
  /**
   * Whether somebody said who it is for. A new entry starts unanswered unless
   * the page was showing one person's week: "everyone" by default puts nobody
   * in charge, and "me" is wrong whenever a parent adds for a child.
   */
  whoChosen: boolean
}

const pad = (value: number): string => String(value).padStart(2, '0')
const timeOf = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}`

/** A new entry on a day: for the person whose week was showing, otherwise still to be said. */
export const emptyEntryDraft = (day: string, person: string | null = null): EntryDraft => ({
  day, end: '', lastDay: '', location: '', notes: '', people: person ? [person] : [], start: '', title: '',
  whoChosen: person !== null,
})

/** An hour after a start time, for the end the form offers; the last minute of the day at most. */
export const hourAfter = (time: string): string => {
  const [hours, minutes] = time.split(':').map(Number)
  if (hours === undefined || minutes === undefined || Number.isNaN(hours) || Number.isNaN(minutes)) return ''
  return hours >= 23 ? '23:59' : `${pad(hours + 1)}:${pad(minutes)}`
}

/** The next whole hour from now, for the start the form offers. */
export const nextHour = (now: Date): string => `${pad(Math.min(now.getHours() + 1, 23))}:00`

export const entryDraftOf = (event: NessieCalendarEvent): EntryDraft => {
  const start = new Date(event.start)
  const end = new Date(event.end)
  const day = dayKey(start)
  // A whole day ends at the midnight after its last day.
  const lastDay = dayKey(event.allDay ? new Date(end.getTime() - 1) : end)
  return {
    day,
    end: event.allDay ? '' : timeOf(end),
    lastDay: lastDay === day ? '' : lastDay,
    location: event.location ?? '',
    notes: event.notes ?? '',
    people: event.everyone ? [] : event.attendees,
    start: event.allDay ? '' : timeOf(start),
    title: event.title,
    whoChosen: true,
  }
}

export type EntryProblem = 'title' | 'day' | 'lastDay' | 'time' | 'who'

/**
 * The event a draft writes. No start time is whole days, from local midnight
 * of the first to the midnight after the last. A start with no end lasts an
 * hour. With no last day, an end at or before the start is the next day's (a
 * sleepover that ends in the morning).
 */
export const entryWriteOf = (draft: EntryDraft): { event: NessieEventWrite } | { problem: EntryProblem } => {
  const title = draft.title.trim()
  if (!title) return { problem: 'title' }
  const day = dayOfKey(draft.day)
  if (!day) return { problem: 'day' }
  const lastDay = draft.lastDay ? dayOfKey(draft.lastDay) : day
  if (!lastDay || lastDay < day) return { problem: 'lastDay' }
  if (!draft.whoChosen) return { problem: 'who' }
  const base = {
    title, away: false, everyone: draft.people.length === 0, attendees: [...draft.people],
    ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
  }
  if (!draft.start) {
    return { event: { ...base, allDay: true, end: addDays(lastDay, 1).toISOString(), start: day.toISOString() } }
  }
  const start = dueInstant(draft.day, draft.start)
  if (!start) return { problem: 'time' }
  let end = draft.end ? dueInstant(dayKey(lastDay), draft.end) : new Date(start.getTime() + 60 * 60 * 1000)
  if (!end) return { problem: 'time' }
  if (end <= start) {
    if (draft.lastDay) return { problem: 'time' }
    end = addDays(end, 1)
  }
  return { event: { ...base, allDay: false, end: end.toISOString(), start: start.toISOString() } }
}

/** A local day and optional time as the instant it names; no time is local midnight. */
export const dueInstant = (day: string, time: string): Date | null => {
  const [year, month, date] = day.split('-').map(Number)
  const [hours, minutes] = time ? time.split(':').map(Number) : [0, 0]
  if (!year || !month || !date) return null
  const due = new Date(year, month - 1, date, hours ?? 0, minutes ?? 0)
  return Number.isNaN(due.getTime()) ? null : due
}
