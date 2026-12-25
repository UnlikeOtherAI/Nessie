import {
  workingIntervals, subtractIntervals, type NessieCalendar, type NessieCalendarEvent, type NessieEventKind,
  type TeamCalendarPerson, type TeamCalendarWeek, type WorkingHours,
} from '@nessie/schemas'

import { addDays, dayKey, localDate, startOfDay } from '../team-calendar/days'
import { calendarEventPath } from './calendar-address'

/**
 * One person's days as the Calendar draws them: everything that takes their
 * time or is due on it, from every source, in one list
 * (docs/standards/nessie-calendars.md → "Mine"). Pure, so what is on a day and
 * where it is drawn are tested without a browser.
 */

export type PlanEntry = {
  /** One per thing on the page, and the same on every day the thing is on. */
  id: string
  kind: NessieEventKind | 'busy' | 'due' | 'off'
  title: string
  start: Date
  end: Date
  allDay: boolean
  where?: string
  /** Marked free where it comes from, or work the reader said they cannot do: shown, and takes no time. */
  free?: boolean
  away?: boolean
  draft?: boolean
  done?: boolean
  /** The reader has not said whether they can. */
  unanswered?: boolean
  /** The reader said they cannot. */
  declined?: boolean
  /** The event itself, for one kept in Nessie. */
  event?: NessieCalendarEvent
  /** The event of the reader's own connected calendar. */
  connected?: TeamCalendarPerson['events'][number]
  /** Where it opens. */
  to?: string
  /** The reader may move it. */
  canChange: boolean
}

export type PlanWords = { untitled: string; busy: string; away: string }

/** A ticket's own page on its board. */
export const ticketPath = (ticket: { id: string; projectId: string | null }): string | undefined =>
  ticket.projectId ? `/projects/${ticket.projectId}/board?task=${encodeURIComponent(ticket.id)}` : undefined

export const whereOf = (event: Pick<NessieCalendarEvent, 'place' | 'location'>): string | undefined =>
  event.place?.name ?? (event.location || undefined)

const answerOf = (event: NessieCalendarEvent, userId: string) =>
  event.answers?.find((answer) => answer.userId === userId)
/** Work somebody was put on and has not answered yet, while an answer still helps. */
export const awaitsAnswer = (event: NessieCalendarEvent, userId: string, now: Date): boolean =>
  event.kind === 'shift' && !event.draft && !event.everyone && event.attendees.includes(userId)
  && !answerOf(event, userId)?.answer && Date.parse(event.end) > now.getTime()

export const entryOfEvent = (
  event: NessieCalendarEvent, { userId, canChange, now }: { userId: string | null; canChange: boolean; now: Date },
): PlanEntry => {
  const where = whereOf(event)
  return {
    id: event.id, kind: event.kind, title: event.title, start: new Date(event.start), end: new Date(event.end),
    allDay: event.allDay, event, to: calendarEventPath(event.id), canChange,
    ...(where ? { where } : {}), ...(event.away ? { away: true } : {}), ...(event.draft ? { draft: true } : {}),
    ...(event.task?.done ? { done: true } : {}),
    ...(userId && awaitsAnswer(event, userId, now) ? { unanswered: true } : {}),
  }
}

/** The calendars the reader may change, by id: a journey follows its shift, so it is not moved by itself. */
export const changeableCalendars = (calendars: readonly NessieCalendar[]): ReadonlySet<string> =>
  new Set(calendars.filter((calendar) => calendar.canChange).map((calendar) => calendar.id))
export const canMove = (event: NessieCalendarEvent, changeable: ReadonlySet<string>): boolean =>
  changeable.has(event.calendarId) && !event.shiftId

/**
 * Everything on the reader's own days. A Nessie event comes whole; the same
 * event on the reader's row of the team's week is left out, so nothing is
 * drawn twice. A connected calendar's events are the reader's own, so they
 * always carry their titles.
 */
export const ownEntries = (week: TeamCalendarWeek, words: PlanWords, now: Date): PlanEntry[] => {
  const self = week.people.find((person) => person.self)
  if (!self) return []
  const changeable = changeableCalendars(week.calendars)
  const kept = new Map<string, NessieCalendarEvent>()
  const own = week.calendars.filter((calendar) => calendar.mine).flatMap((calendar) => calendar.events)
  for (const event of [...week.mine, ...own]) {
    kept.set(event.id, event)
  }
  const connected = self.events.filter((event) => !kept.has(event.id) && !(event.eventId && kept.has(event.eventId)))
  return [
    ...[...kept.values()].map((event): PlanEntry => ({
      ...entryOfEvent(event, { userId: self.userId, canChange: canMove(event, changeable), now }),
      ...(answerOf(event, self.userId)?.answer === 'declined' ? { declined: true, free: true } : {}),
    })),
    ...connected.map((event): PlanEntry => ({
      id: `connected:${event.id}`, kind: 'busy',
      title: event.title ?? (event.away ? words.away : event.title === undefined ? words.busy : words.untitled),
      start: event.allDay ? localDate(event.start) : new Date(event.start),
      end: event.allDay ? localDate(event.end) : new Date(event.end),
      allDay: event.allDay, connected: event, canChange: false,
      ...(event.location ? { where: event.location } : {}), ...(event.free ? { free: true } : {}),
      ...(event.away ? { away: true } : {}),
    })),
    ...week.items.filter((item) => item.assigneeUserId === self.userId).map((item): PlanEntry => {
      const due = localDate(item.due)
      const to = ticketPath(item)
      return {
        id: `due:${item.id}`, kind: 'due', title: item.title, start: due, end: addDays(due, 1), allDay: true,
        canChange: false, ...(to ? { to } : {}), ...(item.done ? { done: true } : {}),
      }
    }),
    ...self.timeOff.map((off, index): PlanEntry => ({
      id: `off:${off.id ?? index}`, kind: 'off', title: words.away, start: new Date(off.start), end: new Date(off.end),
      allDay: true, away: true, canChange: false,
    })),
  ]
}

const DAY_MS = 24 * 60 * 60_000
/** Drawn along the top of a day, not at a time of it: a whole day, or something longer than one. */
export const spansDay = (entry: PlanEntry): boolean =>
  entry.allDay || entry.end.getTime() - entry.start.getTime() >= DAY_MS

export const onDay = (entry: PlanEntry, day: Date): boolean =>
  entry.start < addDays(day, 1)
  && (entry.end > day || (entry.start >= day && entry.end.getTime() === entry.start.getTime()))

const inOrder = (left: PlanEntry, right: PlanEntry): number =>
  left.start.getTime() - right.start.getTime() || right.end.getTime() - left.end.getTime()
  || left.title.localeCompare(right.title)

/** One day's entries: what covers the day first, then the rest as the day goes. */
export const entriesOn = (entries: readonly PlanEntry[], day: Date): { whole: PlanEntry[]; timed: PlanEntry[] } => {
  const on = entries.filter((entry) => onDay(entry, day)).sort(inOrder)
  return { whole: on.filter(spansDay), timed: on.filter((entry) => !spansDay(entry)) }
}

/** What takes the person's time. A ticket's due date does not, nor does what is marked free or not yet published. */
export const takesTime = (entry: PlanEntry): boolean =>
  entry.kind !== 'due' && !entry.free && !entry.draft
  && !(entry.allDay && entry.kind !== 'off' && !entry.away)

const taken = (entries: readonly PlanEntry[]) => entries.filter(takesTime)
  .map((entry) => ({ start: entry.start, end: entry.end }))

/** Minutes of the day's working hours still free; null where the person set no hours or does not work that day. */
export const freeMinutesOn = (
  entries: readonly PlanEntry[], hours: WorkingHours | null, day: Date, from = day,
): number | null => {
  if (!hours) return null
  const working = workingIntervals(hours, day, addDays(day, 1))
  if (working.length === 0) return null
  const start = from > day ? from : day
  const free = subtractIntervals(working, [...taken(entries), { start: day, end: start }])
  return Math.round(free.reduce((total, gap) => total + gap.end.getTime() - gap.start.getTime(), 0) / 60_000)
}

const QUARTER_MS = 15 * 60_000
export const nextQuarter = (instant: Date): Date => new Date(Math.ceil(instant.getTime() / QUARTER_MS) * QUARTER_MS)

/**
 * The first stretch of the person's working time that holds `minutes`, looked
 * for over the days given. With no working hours set, the day is nine to five.
 */
export const nextGap = (
  entries: readonly PlanEntry[], hours: WorkingHours | null, days: readonly Date[], from: Date, minutes: number,
): { start: Date; end: Date } | null => {
  for (const day of days) {
    const next = addDays(day, 1)
    if (next <= from) continue
    const nineToFive = [{
      start: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9),
      end: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 17),
    }]
    const working = hours ? workingIntervals(hours, day, next) : day.getDay() % 6 === 0 ? [] : nineToFive
    for (const gap of subtractIntervals(working, taken(entries))) {
      const start = nextQuarter(gap.start > from ? gap.start : from)
      const end = new Date(start.getTime() + minutes * 60_000)
      if (end <= gap.end) return { start, end }
    }
  }
  return null
}

export type TicketToPlan = { id: string; title: string | null; dueDate: string | null; projectId: string | null }
/**
 * The reader's open tickets with no time set aside from now on, those due
 * first: late, then due in the days shown, then the rest.
 */
export const ticketsToPlan = <T extends TicketToPlan>(
  tickets: readonly T[], entries: readonly PlanEntry[], { now, until }: { now: Date; until: Date },
): { late: T[]; due: T[]; later: T[] } => {
  const planned = new Set(entries.flatMap((entry) =>
    (entry.event?.task && entry.end > now && !entry.draft ? [entry.event.task.id] : [])))
  const today = startOfDay(now)
  const groups: { late: T[]; due: T[]; later: T[] } = { late: [], due: [], later: [] }
  const byDue = [...tickets].filter((ticket) => !planned.has(ticket.id)).sort((left, right) =>
    (left.dueDate ? Date.parse(left.dueDate) : Infinity) - (right.dueDate ? Date.parse(right.dueDate) : Infinity))
  for (const ticket of byDue) {
    const due = ticket.dueDate ? localDate(ticket.dueDate) : null
    groups[!due || due >= until ? 'later' : due < today ? 'late' : 'due'].push(ticket)
  }
  return groups
}

/** The days with something on them, for a list that leaves out the empty ones. */
export const daysWithEntries = (entries: readonly PlanEntry[], days: readonly Date[], todayKey: string): Date[] =>
  days.filter((day) => dayKey(day) === todayKey || entries.some((entry) => onDay(entry, day)))
