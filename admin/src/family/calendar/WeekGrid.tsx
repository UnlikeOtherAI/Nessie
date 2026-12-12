import { CalendarDay, type CalendarDayProps } from './CalendarDay'
import type { WeekDay } from './week'

export const WeekGrid = ({ days, ...props }: Omit<CalendarDayProps, 'day'> & { days: WeekDay[] }) => (
  <div className="fcal-week">
    {days.map((day) => <CalendarDay key={day.key} day={day} {...props} />)}
  </div>
)
