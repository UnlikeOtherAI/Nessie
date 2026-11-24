import { useState } from 'react'
import { dayKey, weekDays } from '../../src/components/features/team-calendar/days'
import { DayView } from '../../src/family/calendar/DayView'
import { WeekGrid } from '../../src/family/calendar/WeekGrid'
import type { WeekDay } from '../../src/family/calendar/week'
import { useNavigationLayout } from '../../src/navigation/mobile-shell'
import '../../src/family/calendar/family-calendar.css'

const days: WeekDay[] = weekDays(new Date(2026, 10, 23)).map((date, index) => ({
  date, key: dayKey(date), clashes: 0,
  entries: index === 0 ? [{ key: 'practice', userId: null, kind: 'item', allDay: true,
    start: date, end: date, title: 'Choir practice', clash: false }] : [],
}))
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options)
const common = { days, todayKey: days[0]!.key, people: new Map(), timeFormat: format({ hour: 'numeric', minute: '2-digit' }) }
const column = format({ weekday: 'short', day: 'numeric', month: 'short' })
const day = format({ weekday: 'long', day: 'numeric', month: 'long' })
const strip = { weekday: format({ weekday: 'short' }), date: format({ day: 'numeric' }) }

export const CalendarExample = () => {
  const [selected, setSelected] = useState(common.todayKey)
  return useNavigationLayout() === 'single'
    ? <DayView {...common} dayFormat={day} onSelect={setSelected} selectedKey={selected} stripFormat={strip} />
    : <WeekGrid {...common} dayFormat={column} />
}
