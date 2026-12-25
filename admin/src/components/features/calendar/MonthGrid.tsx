import { useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'

import { dayKey } from '../team-calendar/days'
import { EntryButton } from './EntryButton'
import { entriesOn, type PlanEntry } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'
import type { PlanDrag, PlanDropzone } from './usePlanDrag'

/** How many of a day's entries its cell lists before it counts the rest. */
const LINES = 4

type Shared = {
  entries: readonly PlanEntry[]
  todayKey: string
  words: CalendarWords
  warnings: ReadonlyMap<string, string>
  drag: PlanDrag
  /** On a phone a cell only marks its days, and the day chosen is listed under the month. */
  single: boolean
  onOpen: (entry: PlanEntry, anchor: HTMLElement) => void
  onDay: (day: Date) => void
}

const Cell = ({ day, month, chosen, entries, todayKey, words, warnings, drag, single, onOpen, onDay }: Shared & {
  day: Date; month: number; chosen: boolean
}) => {
  const { t } = useTranslation('calendarPlan')
  const key = dayKey(day)
  const drop = useDroppable({ id: `cell:${key}`, data: { type: 'day', day } satisfies PlanDropzone })
  const { whole, timed } = entriesOn(entries, day)
  const every = [...whole, ...timed]
  // A month names the work: a shift's own journeys are folded into it, with whatever there is to look at about them.
  const on = new Set(every.map((entry) => entry.id))
  const all = every.filter((entry) => !(entry.event?.shiftId && on.has(entry.event.shiftId)))
  const warningOf = (entry: PlanEntry) => [entry, ...every.filter((other) => other.event?.shiftId === entry.id)]
    .flatMap(({ id }) => warnings.get(id) ?? [])[0]
  const shown = all.length > LINES ? all.slice(0, LINES - 1) : all
  return (
    <div className="cal-cell" data-landing={drag.landing?.day === key ? '' : undefined}
      data-outside={day.getMonth() === month ? undefined : ''} data-today={key === todayKey ? '' : undefined} ref={drop.setNodeRef}>
      <button
        aria-label={all.length > 0 ? t('dayWith', { day: words.long.format(day), count: all.length }) : words.long.format(day)}
        aria-pressed={single ? chosen : undefined} className="cal-cell-day" onClick={() => onDay(day)} type="button"
      >
        <span className="cal-cell-date">{day.getDate()}</span>
        {single ? (
          <span aria-hidden="true" className="cal-cell-dots">
            {all.slice(0, 3).map((entry) => <span className="cal-dot" data-kind={entry.kind} key={entry.id} />)}
          </span>
        ) : null}
      </button>
      {single ? null : shown.map((entry) => (
        <EntryButton day={day} entry={entry} key={entry.id} onOpen={onOpen} warning={warningOf(entry)}
          words={words} />
      ))}
      {!single && shown.length < all.length ? (
        <button className="cal-cell-more" onClick={() => onDay(day)} type="button">
          {t('more', { count: all.length - shown.length })}
        </button>
      ) : null}
    </div>
  )
}

/** A month as whole weeks. Pressing a day opens it; an entry is dragged to another day at the same time. */
export const MonthGrid = ({ days, shown, ...shared }: Shared & { days: readonly Date[]; shown: Date }) => (
  <div className="cal-month" data-layout={shared.single ? 'single' : 'split'}>
    <div aria-hidden="true" className="cal-month-head">
      {days.slice(0, 7).map((day) => (
        <span key={dayKey(day)}>{(shared.single ? shared.words.letter : shared.words.weekday).format(day)}</span>
      ))}
    </div>
    <div className="cal-month-grid">
      {days.map((day) => (
        <Cell {...shared} chosen={dayKey(day) === dayKey(shown)} day={day} key={dayKey(day)} month={shown.getMonth()} />
      ))}
    </div>
  </div>
)
