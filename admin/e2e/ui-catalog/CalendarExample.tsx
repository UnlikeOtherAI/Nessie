import { dayKey, weekDays } from '../../src/components/features/team-calendar/days'
import { Agenda } from '../../src/family/calendar/Agenda'
import { WeekStrip } from '../../src/family/calendar/WeekStrip'
import { groupDays, type WeekDay } from '../../src/family/calendar/week'
import '../../src/family/calendar/family-calendar.css'

const days: WeekDay[] = weekDays(new Date(2026, 10, 23)).map((date, index) => ({
  date, key: dayKey(date), clashes: 0,
  entries: index === 0 ? [{ key: 'practice', userId: null, kind: 'item', allDay: true,
    start: date, end: date, title: 'Choir practice', clash: false }] : [],
}))
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options)
const todayKey = days[0]!.key
const tomorrowKey = days[1]!.key
const formats = {
  day: format({ weekday: 'long', day: 'numeric', month: 'long' }),
  short: format({ weekday: 'short', day: 'numeric' }),
  time: format({ hour: '2-digit', minute: '2-digit' }),
}
const strip = { weekday: format({ weekday: 'short' }), date: format({ day: 'numeric' }) }
const nothing = () => undefined

/** The family week as its page draws it: the seven days, then the list with one line for the empty days. */
export const CalendarExample = () => (
  <div className="fcal" data-view="grown-up">
    <WeekStrip dayFormat={formats.day} days={days} onJump={nothing} onMove={nothing} onSelect={nothing}
      people={new Map()} rangeLabel="23 Nov – 29 Nov" stripFormat={strip} todayKey={todayKey} />
    <Agenda child={false} formats={formats} groups={groupDays(days, new Set([todayKey, tomorrowKey]))}
      markedKey={null} onAdd={nothing} onOpen={nothing} people={new Map()} selfId={null} todayKey={todayKey}
      tomorrowKey={tomorrowKey} who={null} />
  </div>
)
