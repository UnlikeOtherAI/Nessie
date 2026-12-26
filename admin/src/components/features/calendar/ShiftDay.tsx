import type { CSSProperties } from 'react'
import { openPlaces } from '@nessie/schemas'

import { addDays, dayKey } from '../team-calendar/days'
import { entryLook, KindIcon, Marks } from './EntryChip'
import { atMinute } from './plan-layout'
import { whereOf } from './plan-entries'
import { cardsOf, RowName, type BoardShared } from './ShiftBoard'
import { hoursOn, ShiftCard } from './ShiftCard'
import { eventOnDay, NONE_ROW, OPEN_ROW, type ShiftRow } from './shift-rows'

const HOUR = 60

/** The hours worth drawing: what is planned with an hour around it, and never less than a working day. */
export const hoursShown = (rows: readonly ShiftRow[], day: Date): { from: number; until: number } => {
  const end = addDays(day, 1)
  const timed = rows.flatMap((row) => row.events).filter((event) => !event.allDay && eventOnDay(event, day))
  const spans = timed.map((event) => {
    const start = new Date(event.start)
    const finish = new Date(event.end)
    const until = finish >= end ? 24 : Math.ceil(finish.getHours() + finish.getMinutes() / HOUR)
    return [start < day ? 0 : start.getHours(), until] as const
  })
  return {
    from: Math.max(0, Math.min(8, ...spans.map(([from]) => from)) - 1),
    until: Math.min(24, Math.max(17, ...spans.map(([, until]) => until)) + 1),
  }
}

/** Rows of one day whose events overlap are drawn on lines of their own. */
const linesOf = <T extends { from: number; until: number }>(items: readonly T[]): (T & { line: number })[] => {
  const ends: number[] = []
  return [...items].sort((left, right) => left.from - right.from).map((item) => {
    let line = ends.findIndex((end) => end <= item.from)
    if (line < 0) line = ends.length
    ends[line] = item.until
    return { ...item, line }
  })
}

const Timeline = ({ row, day, from, until, now, shared }: {
  row: ShiftRow; day: Date; from: number; until: number; now: Date | null; shared: BoardShared
}) => {
  const { words, warnings, onOpen, canPlan, onAdd } = shared
  const total = (until - from) * HOUR
  const minute = (instant: Date): number => {
    const clock = instant <= day ? 0
      : instant >= addDays(day, 1) ? 24 * HOUR : instant.getHours() * HOUR + instant.getMinutes()
    return Math.min(Math.max(clock - from * HOUR, 0), total)
  }
  const drawn = linesOf(row.events.filter((event) => eventOnDay(event, day)).map((event) => ({
    event,
    from: event.allDay ? 0 : minute(new Date(event.start)),
    until: event.allDay ? total : minute(new Date(event.end)),
  })))
  const lines = Math.max(1, ...drawn.map((item) => item.line + 1))
  return (
    <div className="cal-timeline" style={{ '--cal-lines': lines } as CSSProperties}>
      {canPlan ? (
        <button aria-label={words.t('rows.add', { day: words.long.format(day) })} className="cal-slot" onClick={() => onAdd(row.key, day)} type="button" />
      ) : null}
      {drawn.map(({ event, line, from: left, until: right }) => {
        const missing = openPlaces(event)
        return (
          <button
            aria-label={[event.title, hoursOn(event, day, words), whereOf(event)].filter(Boolean).join(', ')}
            className="cal-bar" key={event.id} onClick={() => onOpen(event)} type="button"
            style={{ left: `${(left / total) * 100}%`, width: `${((right - left) / total) * 100}%`, top: `calc(${line} * var(--cal-line) + 4px)` }}
            {...entryLook(event, event.crew?.colour)}
          >
            <KindIcon kind={event.away ? 'off' : event.kind} />
            <span className="cal-title">{event.title}</span>
            {whereOf(event) ? <span className="cal-shift-note">{whereOf(event)}</span> : null}
            <Marks open={missing > 0 ? words.t('mark.open', { count: missing }) : undefined} warning={warnings.get(event.id)} />
          </button>
        )
      })}
      {now ? <span aria-hidden="true" className="cal-now-across" style={{ left: `${(minute(now) / total) * 100}%` }} /> : null}
    </div>
  )
}

/** One day of shifts with its hours across: who is where at any moment, and the ways between. */
export const ShiftDay = ({ day, now, ...shared }: BoardShared & { day: Date; now: Date }) => {
  const { rows, words, todayKey } = shared
  const { from, until } = hoursShown(rows, day)
  const today = dayKey(day) === todayKey && now.getHours() >= from && now.getHours() < until
  return (
    <div className="cal-daytime" style={{ '--cal-hours': until - from } as CSSProperties}>
      <div className="cal-daytime-row cal-daytime-head">
        <span className="cal-who" />
        <div className="cal-daytime-scale">
          {Array.from({ length: until - from }, (_, index) => (
            <span key={index}>{words.time.format(atMinute(day, (from + index) * HOUR))}</span>
          ))}
        </div>
      </div>
      {rows.map((row) => (
        <div className="cal-daytime-row" data-row={row.key === OPEN_ROW ? 'open' : undefined} key={row.key}>
          <RowName by={shared.by} hours={shared.hours} onRow={shared.onRow} row={row} words={words} />
          <Timeline day={day} from={from} now={today ? now : null} row={row} shared={shared} until={until} />
        </div>
      ))}
    </div>
  )
}

/**
 * The same day on a phone: a card for each shift under the person, crew or
 * place it is on. Rows with nothing are one line.
 */
export const ShiftDayCards = ({ day, ...shared }: BoardShared & { day: Date }) => (
  <div className="cal-cards">
    {shared.rows.map((row) => {
      const cards = cardsOf(row.events.filter((event) => eventOnDay(event, day)))
      if ((row.key === OPEN_ROW || row.key === NONE_ROW) && cards.length === 0) return null
      return (
        <section className="cal-cards-row" data-row={row.key === OPEN_ROW ? 'open' : undefined} key={row.key}>
          <RowName by={shared.by} hours={shared.hours} onRow={shared.onRow} row={row} words={shared.words} />
          {cards.length === 0 ? <p className="cal-cards-none">{shared.words.t('rows.nothing')}</p> : (
            <div className="cal-cards-list">
              {cards.map(({ event, journeys }) => (
                <ShiftCard by={shared.by} day={day} event={event} journeys={journeys} key={event.id} movable={false}
                  onOpen={shared.onOpen} people={shared.people} row={row.key} warning={shared.warnings.get(event.id)}
                  words={shared.words} />
              ))}
            </div>
          )}
        </section>
      )
    })}
  </div>
)
