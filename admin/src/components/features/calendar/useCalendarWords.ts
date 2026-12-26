import { useMemo } from 'react'
import type { NessieCalendar, NessieCalendarEvent, ScheduleCheck } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { userDisplayLabel } from '../../../lib/user-display-label'
import { addDays, dayKey, localDate } from '../team-calendar/days'
import type { PlanView } from './calendar-address'

/** Somebody to name: a teammate, or a row that is about one. */
type Named = { displayName: string | null; self?: boolean }

/** Dates, times, lengths and names as the Calendar writes them, in the reader's language. */
export const useCalendarWords = () => {
  const { t, i18n } = useTranslation('calendarPlan')
  const locale = i18n.language
  return useMemo(() => {
    const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options)
    const time = format({ hour: '2-digit', minute: '2-digit' })
    const day = format({ weekday: 'short', day: 'numeric', month: 'short' })
    const long = format({ weekday: 'long', day: 'numeric', month: 'long' })
    const short = format({ day: 'numeric', month: 'short' })
    const month = format({ month: 'long', year: 'numeric' })
    const letter = format({ weekday: 'narrow' })
    const weekday = format({ weekday: 'short' })
    const weekdayLong = format({ weekday: 'long' })
    const stamp = format({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

    const duration = (minutes: number): string => {
      const total = Math.max(0, Math.round(minutes))
      const hours = Math.floor(total / 60)
      const rest = total % 60
      if (hours === 0) return t('duration.minutes', { minutes: rest })
      return rest === 0 ? t('duration.hours', { hours }) : t('duration.both', { hours, minutes: rest })
    }
    const nameOf = (person: Named | undefined): string =>
      (person ? person.self ? t('you') : userDisplayLabel(person.displayName) : t('someone'))
    return {
      t, locale, time, day, long, short, month, letter, weekday, weekdayLong, stamp, duration, nameOf,
      between: (start: Date, end: Date): string => t('between', { start: time.format(start), end: time.format(end) }),
      /** When something is, whole: its day, and its hours or the days it covers. */
      when: (start: Date, end: Date, allDay: boolean): string => {
        const last = allDay ? addDays(end, -1) : end
        if (allDay) {
          return dayKey(last) <= dayKey(start) ? t('when.allDay', { day: long.format(start) })
            : t('between', { start: day.format(start), end: day.format(last) })
        }
        return dayKey(last) === dayKey(start)
          ? t('when.timed', { day: long.format(start), start: time.format(start), end: time.format(end) })
          : t('between', { start: `${day.format(start)} ${time.format(start)}`, end: `${day.format(end)} ${time.format(end)}` })
      },
      heading: (view: PlanView, days: readonly Date[], shown: Date): string => (view === 'day' ? long.format(shown)
        : view === 'month' ? month.format(shown)
          : t('between', { start: short.format(days[0]!), end: short.format(days[days.length - 1]!) })),
      calendarName: (calendar: Pick<NessieCalendar, 'kind' | 'name'> & { schedule?: boolean | undefined }): string =>
        (calendar.kind === 'person' ? t('calendar.mine')
          // The calendar for shifts is named by what it is until somebody names it.
          : calendar.name || (calendar.schedule ? t('calendar.schedule') : '')),
      /** What an event is called where only its name is told: a shift's journey, named after it, says which way. */
      titleOf: (event: { title: string; leg?: 'there' | 'back' | undefined }): string =>
        (event.leg ? `${event.title}, ${t(`travel.${event.leg}`)}` : event.title),
      dueDate: (value: string): string => day.format(localDate(value)),
    }
  }, [locale, t])
}
export type CalendarWords = ReturnType<typeof useCalendarWords>

/** The warnings that count from when the other event ends; the rest say when it starts. */
const AFTER_THE_OTHER: ReadonlySet<ScheduleCheck['kind']> = new Set(['rest', 'late_journey'])

/** One warning about a plan, as a sentence. */
export const checkSentence = (
  check: ScheduleCheck, { words, people, eventOf, bookables }: {
    words: CalendarWords
    people: readonly (Named & { userId: string })[]
    eventOf: (id: string) => NessieCalendarEvent | undefined
    bookables: readonly { id: string; name: string }[]
  },
): string => {
  const { t } = words
  const other = check.otherEventId ? eventOf(check.otherEventId) : undefined
  const at = other && new Date(AFTER_THE_OTHER.has(check.kind) ? other.end : other.start)
  const values = {
    name: words.nameOf(people.find((person) => person.userId === check.userId)),
    other: other && at ? t('check.other', { title: other.title, time: words.time.format(at) }) : t('check.somethingElse'),
    thing: bookables.find((bookable) => bookable.id === check.bookableId)?.name ?? t('check.something'),
    time: words.duration(check.minutes ?? 0),
  }
  return t(`check.${check.kind}`, { ...values, count: check.count ?? 0 })
}
