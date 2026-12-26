import {
  busyIntervalsOf, mergeIntervals, subtractIntervals, workingIntervals,
  type NessieCalendar, type TeamCalendarPerson, type TimeInterval,
} from '@nessie/schemas'

import { eventInterval } from './availability'
import { addDays, dayKey, localDate } from './days'

/**
 * A month of the team, a day at a time (docs/standards/team-calendar.md): how
 * much of each person's day is taken, and who is away or does not work. Hours
 * are the day view's to draw, and a day opens it. Pure, so every state is
 * tested without a browser.
 */

/** The working day a share is measured against, for somebody who set no hours or does not work that day. */
const USUAL_DAY_MINUTES = 8 * 60

export type MonthDay = {
  key: string
  day: Date
  /** They work on other days, by the hours they set. */
  off: boolean
  /** Away for all of the time they would work, or for some of it. */
  away: 'whole' | 'part' | null
  /** Minutes taken, and how much of a working day that is, 0 to 1. */
  minutes: number
  taken: number
  /** Something lasts the whole day, so its minutes say nothing. */
  allDay: boolean
  /** What it is, where its owner says. */
  titles: string[]
}

const minutesOf = (intervals: readonly TimeInterval[]): number =>
  Math.round(intervals.reduce((sum, { start, end }) => sum + end.getTime() - start.getTime(), 0) / 60_000)

/** The parts of `intervals` inside `day`, each stretch once. */
const within = (intervals: readonly TimeInterval[], day: TimeInterval): TimeInterval[] =>
  mergeIntervals(intervals.filter(({ start, end }) => start < day.end && end > day.start).map(({ start, end }) => ({
    start: start < day.start ? day.start : start, end: end > day.end ? day.end : end,
  })))

const wholeDay = (day: Date): TimeInterval => ({ start: day, end: addDays(day, 1) })

/** Each named thing once, in the order the day has them. */
const named = (events: readonly { title?: string | undefined; start: Date }[]): string[] =>
  [...new Set([...events].sort((left, right) => left.start.getTime() - right.start.getTime())
    .flatMap(({ title }) => title?.trim() || []))]

/** One person's days. What their calendar does not tell the reader is left to the row to say. */
export const monthDaysOf = (person: TeamCalendarPerson, days: readonly Date[]): MonthDay[] => {
  const events = person.events.map((event) => ({ ...eventInterval(event), event }))
  const away = [
    ...events.filter(({ event }) => event.away),
    ...person.timeOff.map((entry) => ({ start: new Date(entry.start), end: new Date(entry.end) })),
  ]
  const busy = busyIntervalsOf({ events: person.events.filter((event) => !event.away), timeOff: [] }, localDate)
  const hours = person.workingHours && days.length > 0
    ? workingIntervals(person.workingHours, days[0]!, addDays(days[days.length - 1]!, 1)) : null
  return days.map((day): MonthDay => {
    const whole = wholeDay(day)
    const working = hours && within(hours, whole)
    const off = working?.length === 0
    const gone = within(away, whole)
    const expected = working && !off ? working : [whole]
    const taken = within(busy, whole)
    const minutes = minutesOf(taken)
    const length = working && !off ? minutesOf(working) : USUAL_DAY_MINUTES
    return {
      key: dayKey(day), day, off,
      away: gone.length === 0 ? null : subtractIntervals(expected, gone).length === 0 ? 'whole' : 'part',
      minutes, taken: Math.min(1, minutes / length),
      allDay: taken.length > 0 && subtractIntervals([whole], taken).length === 0,
      titles: named(events.filter(({ start, end }) => start < whole.end && end > whole.start)
        .map(({ event, start }) => ({ title: event.title, start }))),
    }
  })
}

export type CalendarMonthDay = { key: string; day: Date; titles: string[]; count: number; away: boolean }

/** What a calendar kept in Nessie holds on each day. */
export const calendarMonthOf = (calendar: NessieCalendar, days: readonly Date[]): CalendarMonthDay[] => {
  const events = calendar.events.map((event) => ({
    title: event.title, away: event.away, start: new Date(event.start), end: new Date(event.end),
  }))
  return days.map((day) => {
    const { start, end } = wholeDay(day)
    const on = events.filter((event) => event.start < end && event.end > start)
    const away = on.length > 0 && on.every((event) => event.away)
    return { key: dayKey(day), day, titles: named(on), count: on.length, away }
  })
}

export type FreeMonthDay = { key: string; day: Date; minutes: number; taken: number }

/** How long everyone who can be checked is free together on each day. */
export const freeMonthOf = (
  slots: readonly TimeInterval[], days: readonly Date[],
): FreeMonthDay[] => days.map((day) => {
  const minutes = minutesOf(within(slots, wholeDay(day)))
  return { key: dayKey(day), day, minutes, taken: Math.min(1, minutes / USUAL_DAY_MINUTES) }
})
