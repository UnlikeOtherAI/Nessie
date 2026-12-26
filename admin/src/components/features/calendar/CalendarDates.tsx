import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { TabBar } from '../../primitives/TabBar'
import { addDays, dayKey, startOfWeek } from '../team-calendar/days'
import type { PlanView } from './calendar-address'
import type { CalendarPlan } from './useCalendarPlan'
import type { CalendarWords } from './useCalendarWords'

/**
 * The dates row every part of the Calendar opens with: back, the days shown,
 * on, today, and how much time to see at once.
 */
export const CalendarDates = <V extends PlanView>({ plan, views, words, children }: {
  plan: CalendarPlan<V>
  views: readonly V[]
  words: CalendarWords
  /** The part's own controls, after the views. */
  children?: ReactNode
}) => {
  const { t } = useTranslation('calendarPlan')
  const { view } = plan
  return (
    <div className="cal-toolbar">
      <div className="cal-dates">
        <button aria-label={t(`step.${view}.back`)} className="admin-button cal-arrow" onClick={() => plan.step(-1)} type="button">
          <ChevronLeft aria-hidden="true" size={16} strokeWidth={1.8} />
        </button>
        <p aria-live="polite" className="cal-heading">{words.heading(view, plan.days, plan.day)}</p>
        <button aria-label={t(`step.${view}.on`)} className="admin-button cal-arrow" onClick={() => plan.step(1)} type="button">
          <ChevronRight aria-hidden="true" size={16} strokeWidth={1.8} />
        </button>
        {plan.todayShown && (view !== 'list' || dayKey(plan.day) === plan.todayKey) ? null : (
          <button className="admin-button" onClick={() => plan.setDay(plan.today)} type="button">{t('today')}</button>
        )}
      </div>
      <div className="cal-controls">
        <TabBar<V>
          ariaLabel={t('view.label')} collapse="never" fullWidth={plan.single}
          items={views.map((value) => ({ label: t(`view.${value}`), value }))}
          onChange={plan.setView} role="radiogroup" touchTarget value={view}
        />
        {children}
      </div>
    </div>
  )
}

/** A phone's week as a strip, any day of it a tap away. `marked` days have something on them. */
export const DayStrip = ({ plan, words, marked }: {
  plan: Pick<CalendarPlan, 'day' | 'todayKey' | 'setDay'>; words: CalendarWords; marked?: ReadonlySet<string>
}) => {
  const shown = dayKey(plan.day)
  return (
    <div className="cal-strip">
      {Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(plan.day), index)).map((day) => {
        const key = dayKey(day)
        return (
          <button aria-label={words.long.format(day)} aria-pressed={key === shown} className="cal-strip-day"
            data-today={key === plan.todayKey ? '' : undefined} key={key} onClick={() => plan.setDay(day)} type="button">
            <span aria-hidden="true" className="cal-strip-letter">{words.letter.format(day)}</span>
            <span aria-hidden="true" className="cal-strip-date">{day.getDate()}</span>
            <span aria-hidden="true" className="cal-strip-mark" data-marked={marked?.has(key) ? '' : undefined} />
          </button>
        )
      })}
    </div>
  )
}
