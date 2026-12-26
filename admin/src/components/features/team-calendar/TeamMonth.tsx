import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { CommonFreeTime, NessieCalendar, TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import type { CalendarWords } from '../calendar/useCalendarWords'
import { LANE_REASONS, type AvailabilityRow } from './availability'
import { dayKey, type PersonColour } from './days'
import { calendarMonthOf, freeMonthOf, monthDaysOf, type MonthDay } from './month'
import { CalendarRowName, FreeRowName, PersonRowName } from './RowNames'
import './team-month.css'

type Mark = { key: string; day: Date; label: string; kind?: 'away' | 'part' | 'off'; taken?: number; count?: number }

/**
 * A month of the team: the same rows as a day or a week, one square a day. A
 * square fills as the day does, is hatched while its person is away or does
 * not work, and opens the day, where every hour and every event is.
 */
export const TeamMonth = ({
  days, rows, people, colours, calendars, free, words, todayKey, nameOf, onOpenDay, onOpenPerson,
}: {
  days: readonly Date[]
  rows: readonly AvailabilityRow[]
  people: readonly TeamCalendarPerson[]
  colours: ReadonlyMap<string, PersonColour>
  calendars: {
    shown: readonly NessieCalendar[]
    nameOf: (calendar: NessieCalendar) => string
    onAdd: (calendar: NessieCalendar) => void
  }
  /** Absent while one calendar is on screen: when everyone is free is the overview's question. */
  free?: Pick<CommonFreeTime, 'slots' | 'checked'>
  words: CalendarWords
  todayKey: string
  nameOf: (person: { displayName: string | null; self: boolean }) => string
  onOpenDay: (day: Date) => void
  onOpenPerson: (userId: string) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const plans = useMemo(
    () => new Map(people.map((person) => [person.userId, monthDaysOf(person, days)])), [days, people])
  const first = dayKey(days[0]!)
  const today = days.some((day) => dayKey(day) === todayKey)

  // Where the days scroll sideways, the month opens on today.
  const gridRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const grid = gridRef.current
    const head = grid?.querySelector<HTMLElement>('.tcal-month-days')
    const day = head?.querySelector<HTMLElement>('[data-today]')
    if (grid && head) grid.scrollLeft = day ? day.offsetLeft - head.offsetLeft : 0
  }, [first, today])

  const personLabel = (name: string, entry: MonthDay, unknown: string | null): string => {
    const nothing = entry.away === null && entry.minutes === 0 && entry.titles.length === 0
    return [
      name, words.long.format(entry.day),
      entry.away === 'whole' ? t('away') : entry.away === 'part' ? t('month.partlyAway') : null,
      entry.allDay ? `${t('busy')}, ${t('allDay')}`
        : entry.minutes > 0 ? t('month.busyFor', { time: words.duration(entry.minutes) }) : null,
      ...entry.titles,
      nothing ? unknown ?? t(entry.off ? 'notWorking' : 'month.nothing') : null,
    ].filter(Boolean).join(', ')
  }
  const lane = (marks: readonly Mark[]) => (
    <div className="tcal-lane tcal-month-days" role="cell">
      {marks.map((mark) => (
        <button aria-label={mark.label} className="tcal-month-day" data-day={mark.key} data-kind={mark.kind}
          data-today={mark.key === todayKey ? '' : undefined} key={mark.key} onClick={() => onOpenDay(mark.day)}
          title={mark.label} type="button">
          {mark.taken ? (
            <span aria-hidden="true" className="tcal-month-fill" style={{ '--tcal-taken': mark.taken } as CSSProperties} />
          ) : null}
          {mark.count ? <span aria-hidden="true" className="tcal-month-count">{mark.count}</span> : null}
        </button>
      ))}
    </div>
  )

  return (
    <div aria-label={t('grid.label')} className="tcal-grid" data-view="month" ref={gridRef} role="table"
      style={{ '--tcal-divisions': days.length } as CSSProperties}>
      <div className="tcal-row tcal-head" role="row">
        <div className="tcal-who" role="columnheader"><span className="tcal-sr">{t('grid.person')}</span></div>
        <div className="tcal-month-days" role="columnheader">
          {days.map((day) => (
            <button aria-label={words.long.format(day)} className="tcal-month-date" key={dayKey(day)}
              data-today={dayKey(day) === todayKey ? '' : undefined} onClick={() => onOpenDay(day)} type="button">
              <span aria-hidden="true">{words.letter.format(day)}</span>
              <span aria-hidden="true">{day.getDate()}</span>
            </button>
          ))}
        </div>
      </div>

      {free ? (
        <div className="tcal-row tcal-free-row" data-state={free.checked.length > 0 ? 'shown' : 'unknown'} role="row">
          <FreeRowName checked={free.checked.length} total={people.length} />
          {lane(freeMonthOf(free.slots, days).map((entry) => ({
            ...entry,
            label: [words.long.format(entry.day), free.checked.length === 0 ? t('freeTime.nobody')
              : entry.minutes > 0 ? t('month.free', { time: words.duration(entry.minutes) }) : t('month.noFree')].join(', '),
          })))}
        </div>
      ) : null}

      {calendars.shown.map((calendar) => {
        const name = calendars.nameOf(calendar)
        return (
          <div className="tcal-row tcal-calendar-row" data-calendar-kind={calendar.kind} key={calendar.id} role="row">
            <CalendarRowName calendar={calendar} name={name} onAdd={calendars.onAdd} />
            {lane(calendarMonthOf(calendar, days).map(({ key, day, titles, count, away }) => ({
              key, day, count, ...(away ? { kind: 'away' as const } : {}),
              label: [name, words.long.format(day), ...(count > 0 ? titles : [t('month.nothing')])].join(', '),
            })))}
          </div>
        )
      })}

      {rows.map((row) => {
        const name = nameOf(row)
        // A calendar that is not shown says so under the name, and a day with nothing known on it says it again.
        const reason = row.state === 'shown' ? null : t(LANE_REASONS[row.state])
        return (
          <div className="tcal-row" data-person-colour={colours.get(row.userId)} data-self={row.self ? '' : undefined}
            data-state={row.state} key={row.userId} role="row">
            <PersonRowName name={name} notes={reason ? [{ text: reason, title: t('row.notCountedFree') }] : []}
              onOpen={onOpenPerson} row={row} />
            {lane((plans.get(row.userId) ?? []).map((entry) => ({
              key: entry.key, day: entry.day, taken: entry.taken, label: personLabel(name, entry, reason),
              ...(entry.away === 'whole' ? { kind: 'away' as const } : entry.away ? { kind: 'part' as const }
                : entry.off ? { kind: 'off' as const } : {}),
            })))}
          </div>
        )
      })}
    </div>
  )
}
