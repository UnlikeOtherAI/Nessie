import { useCallback, useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useTabParam } from '../../../navigation/useTabParam'
import { CALENDAR_VIEWS, peopleOfParam, type CalendarView } from './calendar-address'
import { addDays, dayKey, dayOfKey, startOfWeek } from './days'

/**
 * What Clients › Calendar shows, kept in its address so a link reopens the
 * same view: `view` (day or week), `day` (a local date; absent is today) and
 * `people` (user ids; absent is everyone). Each change replaces the entry, as
 * a tab change does: it alters what the screen shows, not where the reader is.
 */
export const useCalendarAddress = (today: Date) => {
  const [view, setView] = useTabParam<CalendarView>('view', CALENDAR_VIEWS, 'day')
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const rawDay = searchParams.get('day')
  const rawPeople = searchParams.get('people')

  const day = useMemo(() => (rawDay ? dayOfKey(rawDay) : null) ?? today, [rawDay, today])
  const people = useMemo(() => peopleOfParam(rawPeople), [rawPeople])

  const write = useCallback((name: string, value: string | null) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set(name, value)
      else next.delete(name)
      return next
    }, { replace: true, state })
  }, [setSearchParams, state])

  const setDay = useCallback((next: Date) => {
    // Today is the page's default, so the common address stays clean.
    write('day', dayKey(next) === dayKey(today) ? null : dayKey(next))
  }, [today, write])
  const setPeople = useCallback((next: readonly string[] | null) => {
    write('people', next && next.length > 0 ? next.join(',') : null)
  }, [write])

  /** The local days on screen: the day, or its Monday-to-Sunday week. */
  const days = useMemo(() => {
    if (view === 'day') return [day]
    const monday = startOfWeek(day)
    return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
  }, [day, view])
  /** The instants the read covers: local midnight to local midnight. */
  const from = days[0]!.toISOString()
  const to = addDays(days[days.length - 1]!, 1).toISOString()
  const step = useCallback((direction: 1 | -1) => {
    setDay(addDays(day, direction * (view === 'day' ? 1 : 7)))
  }, [day, setDay, view])

  return { view, setView, day, setDay, days, from, to, step, people, setPeople }
}
