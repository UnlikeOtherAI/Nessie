import { useCallback, useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useTabParam } from '../../../navigation/useTabParam'
import { planStep } from '../calendar/calendar-address'
import {
  CALENDAR_VIEWS, DEFAULT_MEETING_LENGTH, peopleOfParam, type CalendarView, type MeetingLength,
} from './calendar-address'
import { addDays, dayKey, dayOfKey, monthDays, startOfWeek, weekDays } from './days'

/**
 * What the Calendar page shows, kept in its address so a link reopens the
 * same view: `view` (day, week or month), `day` (a local date; absent is today),
 * `people` (user ids; absent is everyone) and `calendar` (one calendar kept in
 * Nessie the page is narrowed to; absent is all). Each change replaces the entry, as
 * a tab change does: it alters what the screen shows, not where the reader is.
 */
export const useCalendarAddress = (today: Date) => {
  const [view, setView] = useTabParam<CalendarView>('view', CALENDAR_VIEWS, 'day')
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const rawDay = searchParams.get('day')
  const rawPeople = searchParams.get('people')
  const calendar = searchParams.get('calendar')

  const day = useMemo(() => (rawDay ? dayOfKey(rawDay) : null) ?? today, [rawDay, today])
  const people = useMemo(() => peopleOfParam(rawPeople), [rawPeople])

  // One replace per change: two updates in one tick would each start from the
  // same address, and the second would undo the first.
  const write = useCallback((changes: Record<string, string | null>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value)
        else next.delete(name)
      }
      return next
    }, { replace: true, state })
  }, [setSearchParams, state])

  const setDay = useCallback((next: Date) => {
    // Today is the page's default, so the common address stays clean.
    write({ day: dayKey(next) === dayKey(today) ? null : dayKey(next) })
  }, [today, write])
  const setPeople = useCallback((next: readonly string[] | null) => {
    write({ people: next && next.length > 0 ? next.join(',') : null })
  }, [write])
  /** One person's week: that person alone, seven days. */
  const openPersonWeek = useCallback((userId: string) => {
    write({ people: userId, view: 'week' })
  }, [write])

  /** Several parts of the address in one change, as a page tool names them. */
  const show = useCallback((change: {
    view?: CalendarView; day?: Date; people?: readonly string[] | null; length?: MeetingLength
    calendar?: string | null
  }) => {
    write({
      ...(change.view ? { view: change.view === 'day' ? null : change.view } : {}),
      ...(change.day ? { day: dayKey(change.day) === dayKey(today) ? null : dayKey(change.day) } : {}),
      ...(change.people !== undefined
        ? { people: change.people && change.people.length > 0 ? change.people.join(',') : null } : {}),
      ...(change.length ? { length: change.length === DEFAULT_MEETING_LENGTH ? null : change.length } : {}),
      ...(change.calendar !== undefined ? { calendar: change.calendar } : {}),
    })
  }, [today, write])

  /** The local days on screen: the day, its Monday-to-Sunday week, or its month. */
  const days = useMemo(() => (view === 'day' ? [day] : view === 'week' ? weekDays(startOfWeek(day)) : monthDays(day)), [day, view])
  /** The instants the read covers: local midnight to local midnight. */
  const from = days[0]!.toISOString()
  const to = addDays(days[days.length - 1]!, 1).toISOString()
  const step = useCallback((direction: 1 | -1) => {
    setDay(planStep(view, day, direction))
  }, [day, setDay, view])

  return { view, setView, day, setDay, days, from, to, step, people, setPeople, openPersonWeek, show, calendar }
}
