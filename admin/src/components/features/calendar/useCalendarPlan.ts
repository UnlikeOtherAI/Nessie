import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { useTabParam } from '../../../navigation/useTabParam'
import { dayKey, dayOfKey, startOfDay } from '../team-calendar/days'
import { dayOfParam, dayParam, planDays, planRange, planStep, type PlanView } from './calendar-address'

/** The clock, read again each minute so "now" and what is over move by themselves. */
export const useNow = (): Date => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

/**
 * The days one part of the Calendar shows, kept in its address: `view`, and
 * `day` when it is not today. A phone and a wide window open on the view that
 * fits each, unless the address names one.
 */
export const useCalendarPlan = <V extends PlanView>(
  wideViews: readonly V[], wide: V, phone: V, phoneViews: readonly V[] = wideViews,
) => {
  const single = useNavigationLayout() === 'single'
  const now = useNow()
  // Today changes with the date, not with the minute, so the read stays put all day.
  const todayKey = dayKey(now)
  const today = useMemo(() => dayOfKey(todayKey) ?? startOfDay(new Date()), [todayKey])
  const fallback = single ? phone : wide
  // Resolve links against the views the toolbar offers before choosing the read range and arrow step.
  const views = single ? phoneViews : wideViews
  const [view, setView] = useTabParam<V>('view', views, fallback)
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const rawDay = searchParams.get('day')
  const day = useMemo(() => dayOfParam(rawDay, today), [rawDay, today])

  /** Every part of the address in one change: two in one tick would each start from the same one. */
  const show = useCallback((change: {
    view?: V; day?: Date; params?: Readonly<Record<string, string>>
  }) => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    if (change.view) {
      if (change.view === fallback) next.delete('view')
      else next.set('view', change.view)
    }
    if (change.day) {
      if (dayKey(change.day) === todayKey) next.delete('day')
      else next.set('day', dayParam(change.day))
    }
    for (const [name, value] of Object.entries(change.params ?? {})) next.set(name, value)
    return next
  }, { replace: true, state }), [fallback, setSearchParams, state, todayKey])

  const days = useMemo(() => planDays(view, day), [day, view])
  const { from, to } = useMemo(() => planRange(days), [days])
  return {
    single, now, today, todayKey, views, view, setView, day, days, from, to, show,
    setDay: useCallback((next: Date) => show({ day: next }), [show]),
    step: useCallback((direction: 1 | -1) => show({ day: planStep(view, day, direction) }), [day, show, view]),
    todayShown: days.some((date) => dayKey(date) === todayKey),
  }
}
export type CalendarPlan<V extends PlanView = PlanView> = ReturnType<typeof useCalendarPlan<V>>
