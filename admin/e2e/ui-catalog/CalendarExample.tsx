import { useState } from 'react'
import { addDays, dayKey, weekDays } from '../../src/components/features/team-calendar/days'
import { HoursView } from '../../src/family/calendar/HoursView'
import { WeekStrip } from '../../src/family/calendar/WeekStrip'
import type { WeekDay } from '../../src/family/calendar/week'
import { useMobileLayout } from '../../src/navigation/mobile-shell'
import '@nessie/family-ui/styles.css'
import '../../src/family/calendar/family-calendar.css'

const today = new Date(2026, 10, 23)
const todayKey = dayKey(today)
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options)
const range = format({ day: 'numeric', month: 'short' })
const formats = {
  day: format({ weekday: 'long', day: 'numeric', month: 'long' }),
  strip: { weekday: format({ weekday: 'short' }), date: format({ day: 'numeric' }) },
  time: format({ hour: '2-digit', minute: '2-digit' }),
}
const nothing = () => undefined

export const CalendarExample = () => {
  const [start, setStart] = useState(today)
  const [place, setPlace] = useState(0)
  const oneDay = useMobileLayout()
  const days: WeekDay[] = weekDays(start).map((date) => ({
    date, key: dayKey(date), clashes: 0,
    entries: dayKey(date) === todayKey ? [{ key: 'practice', userId: null, kind: 'item', allDay: true,
      start: date, end: date, title: 'Choir practice', clash: false }] : [],
  }))
  const chosen = days[place]!
  const move = (date: Date) => { setStart(date); setPlace(0) }
  return (
    <div className="fcal fcal-layout" data-view="grown-up">
      <WeekStrip chosen={oneDay ? chosen.key : undefined} dayFormat={formats.day} days={days}
        onChoose={(key) => setPlace(days.findIndex((day) => day.key === key))}
        onJump={move} onMove={(by) => move(addDays(start, by * 7))}
        onToday={chosen.key === todayKey && place === 0 ? undefined : () => move(today)}
        people={new Map()} rangeLabel={range.formatRange(start, days[6]!.date)} stripFormat={formats.strip} todayKey={todayKey} />
      <HoursView child={false} days={oneDay ? [chosen] : days} formats={formats} markedKey={null} now={today}
        onAdd={nothing} onOpen={nothing} people={new Map()} selfId={null} todayKey={todayKey} who={null} wide={chosen.key} />
    </div>
  )
}
