import { useEffect, useMemo, useRef, type CSSProperties, type MouseEvent } from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { workingIntervals, subtractIntervals, type WorkingHours } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { addDays, dayKey } from '../team-calendar/days'
import { EntryButton, entryLabel } from './EntryButton'
import { entryLook, KindIcon, Marks } from './EntryChip'
import { entriesOn, freeMinutesOn, type PlanEntry } from './plan-entries'
import { atMinute, firstMinuteOf, placeEntries, type PlacedEntry } from './plan-layout'
import type { CalendarWords } from './useCalendarWords'
import { HOUR_PX, type PlanDrag, type PlanDragged, type PlanDropzone } from './usePlanDrag'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
/** The width of the hours beside the days (calendar.css, `.cal-days-row`). */
const HOURS_PX = 52
const px = (minutes: number): number => (minutes / 60) * HOUR_PX
/** What a block's border and padding take, and what a line of it does (calendar.css, `.cal-block`). */
const BLOCK_EDGE_PX = 8
const BLOCK_LINE_PX = 15

type Shared = {
  entries: readonly PlanEntry[]
  hours: WorkingHours | null
  now: Date
  todayKey: string
  words: CalendarWords
  warnings: ReadonlyMap<string, string>
  drag: PlanDrag
  onOpen: (entry: PlanEntry, anchor: HTMLElement) => void
  onCreate: (start: Date) => void
}

const Block = ({ placed, words, warning, onOpen }: {
  placed: PlacedEntry; words: CalendarWords; warning?: string | undefined; onOpen: Shared['onOpen']
}) => {
  const { entry } = placed
  const move = useDraggable({
    id: `block:${entry.id}`, data: { type: 'entry', entry } satisfies PlanDragged, disabled: !entry.canChange,
  })
  const stretch = useDraggable({
    id: `stretch:${entry.id}`, data: { type: 'stretch', entry } satisfies PlanDragged, disabled: !entry.canChange,
  })
  const height = px(placed.height) - 2
  const fit = Math.max(1, Math.floor((height - BLOCK_EDGE_PX) / BLOCK_LINE_PX))
  const style = {
    top: px(placed.top), height, '--cal-fit': fit,
    left: `${(placed.column / placed.columns) * 100}%`, width: `calc(${100 / placed.columns}% - 3px)`,
  } as CSSProperties
  return (
    <div className="cal-block" data-dragging={move.isDragging || stretch.isDragging ? '' : undefined}
      data-short={fit === 1 ? '' : undefined} style={style} {...entryLook(entry)}>
      <button
        {...(entry.canChange ? move.listeners : {})}
        aria-label={entryLabel(entry, words)} className="cal-block-press" data-movable={entry.canChange ? '' : undefined}
        onClick={(event) => onOpen(entry, event.currentTarget)} ref={move.setNodeRef} type="button"
      >
        <span className="cal-block-line">
          <KindIcon kind={entry.kind} />
          <Marks declined={entry.declined ? words.t('standing.declined') : undefined} 
            unanswered={entry.unanswered ? words.t('mark.unanswered') : undefined} warning={warning} />
          <span className="cal-title">{entry.title}</span>
        </span>
        <span className="cal-block-note">{words.between(entry.start, entry.end)}</span>
        {entry.where ? <span className="cal-block-note">{entry.where}</span> : null}
      </button>
      {entry.canChange ? <span aria-hidden="true" className="cal-block-stretch" ref={stretch.setNodeRef} {...stretch.listeners} /> : null}
    </div>
  )
}

const WholeDay = ({ day, whole, words, warnings, onOpen }: { day: Date; whole: readonly PlanEntry[] }
  & Pick<Shared, 'words' | 'warnings' | 'onOpen'>) => {
  const drop = useDroppable({ id: `whole:${dayKey(day)}`, data: { type: 'day', day } satisfies PlanDropzone })
  return (
    <div className="cal-whole" data-over={drop.isOver ? '' : undefined} ref={drop.setNodeRef}>
      {whole.map((entry) => (
        <EntryButton day={day} entry={entry} key={entry.id} onOpen={onOpen} warning={warnings.get(entry.id)}
          words={words} />
      ))}
    </div>
  )
}

const HourColumn = ({ day, timed, hours, now, todayKey, words, warnings, drag, onOpen, onCreate }: Shared
  & { day: Date; timed: readonly PlanEntry[] }) => {
  const { t } = useTranslation('calendarPlan')
  const key = dayKey(day)
  const drop = useDroppable({ id: `hours:${key}`, data: { type: 'hours', day } satisfies PlanDropzone })
  const placed = useMemo(() => placeEntries(timed, day), [day, timed])
  // Outside working hours is shaded, so what is still free to plan into reads at a glance.
  const shades = useMemo(() => (hours ? subtractIntervals([{ start: day, end: addDays(day, 1) }],
    workingIntervals(hours, day, addDays(day, 1))) : []), [day, hours])
  const minute = (instant: Date) => (instant >= addDays(day, 1) ? 1440 : instant.getHours() * 60 + instant.getMinutes())
  const landing = drag.landing?.hours && drag.landing.day === key ? drag.landing : null
  const create = (event: MouseEvent<HTMLButtonElement>) => {
    // Pressed with the keyboard there is no point on the day: the morning, or the next hour of today.
    const pressed = event.detail === 0 ? (key === todayKey ? minute(now) + 30 : 9 * 60)
      : (event.nativeEvent.offsetY / HOUR_PX) * 60
    onCreate(atMinute(day, Math.floor(pressed / 30) * 30))
  }
  return (
    <div className="cal-column" data-today={key === todayKey ? '' : undefined} ref={drop.setNodeRef}>
      {shades.map((shade) => (
        <span aria-hidden="true" className="cal-shade" key={shade.start.getTime()}
          style={{ top: px(minute(shade.start)), height: px(minute(shade.end) - minute(shade.start)) }} />
      ))}
      <button aria-label={t('newOn', { day: words.long.format(day) })} className="cal-slot" onClick={create} type="button" />
      {placed.map((item) => (
        <Block key={item.entry.id} onOpen={onOpen} placed={item} warning={warnings.get(item.entry.id)} words={words} />
      ))}
      {landing ? (
        <div aria-hidden="true" className="cal-landing" style={{
          top: px(minute(landing.start)),
          height: Math.max(px(15), px((landing.end.getTime() - landing.start.getTime()) / 60_000)),
        }}>{words.between(landing.start, landing.end)}</div>
      ) : null}
      {key === todayKey ? <span aria-hidden="true" className="cal-now" style={{ top: px(minute(now)) }} /> : null}
    </div>
  )
}

/**
 * A day or a week with its hours down the side: what covers a day along the
 * top, the rest at its time, and the working hours still free in each day's
 * heading. Pressing an empty hour starts something there; dragging an entry
 * moves it, and dragging its lower edge makes it longer. A week wider than its
 * page scrolls sideways and opens on `chosen`.
 */
export const DayColumns = ({ chosen, days, onDay, ...shared }: Shared & {
  chosen: Date
  days: readonly Date[]
  /** A day's heading opens that day alone; absent when it already is. */
  onDay?: ((day: Date) => void) | undefined
}) => {
  const { t } = useTranslation('calendarPlan')
  const { entries, hours, now, todayKey, words } = shared
  const byDay = useMemo(() => days.map((day) => ({ day, ...entriesOn(entries, day) })), [days, entries])
  const scroller = useRef<HTMLDivElement | null>(null)
  const chosenAt = Math.max(0, days.findIndex((day) => dayKey(day) === dayKey(chosen)))
  const range = `${dayKey(days[0]!)}:${days.length}:${chosenAt}`
  const starts = useMemo(() => {
    const [first] = hours ? days.flatMap((day) => workingIntervals(hours, day, addDays(day, 1)).slice(0, 1)) : []
    return first ? first.start.getHours() * 60 : null
  }, [days, hours])
  const first = firstMinuteOf(byDay.flatMap((day) => day.timed), starts)
  // Opens on the working day and the chosen one, once for each: what a person scrolled to stays where they left it.
  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (opened.current === range || !scroller.current) return
    opened.current = range
    scroller.current.scrollTop = px(first)
    scroller.current.scrollLeft = (chosenAt * (scroller.current.scrollWidth - HOURS_PX)) / days.length
  }, [chosenAt, days.length, first, range])

  return (
    <div className="cal-days" ref={scroller} style={{ '--cal-days': days.length } as CSSProperties}>
      <div className="cal-days-top">
        <div className="cal-days-row">
          <span className="cal-gutter" />
          {byDay.map(({ day }) => {
            const free = freeMinutesOn(entries, hours, day, dayKey(day) === todayKey ? now : day)
            const past = dayKey(day) < todayKey
            const name = (
              <>
                <span className="cal-day-name">{words.weekday.format(day)}</span>
                <span className="cal-day-date">{day.getDate()}</span>
              </>
            )
            return (
              <div className="cal-day-head" data-today={dayKey(day) === todayKey ? '' : undefined} key={dayKey(day)}>
                {onDay ? <button aria-label={t('openDay', { day: words.long.format(day) })} className="cal-day-open"
                  onClick={() => onDay(day)} type="button">{name}</button> : <span className="cal-day-open">{name}</span>}
                {free === null || past ? null : (
                  <span className="cal-day-free" data-none={free === 0 ? '' : undefined}>
                    {free === 0 ? t('free.none') : t('free.left', { time: words.duration(free) })}
                  </span>
                )}
              </div>
            )
          })}
        </div>
        {byDay.some(({ whole }) => whole.length > 0) || shared.drag.dragged ? (
          <div className="cal-days-row cal-days-whole">
            <span className="cal-gutter">{t('allDay')}</span>
            {byDay.map(({ day, whole }) => <WholeDay {...shared} day={day} key={dayKey(day)} whole={whole} />)}
          </div>
        ) : null}
      </div>
      <div className="cal-days-row cal-days-hours" style={{ height: px(24 * 60) }}>
        <div aria-hidden="true" className="cal-gutter cal-hours">
          {HOURS.slice(1).map((hour) => (
            <span className="cal-hour" key={hour} style={{ top: px(hour * 60) }}>{words.time.format(atMinute(days[0]!, hour * 60))}</span>
          ))}
        </div>
        {byDay.map(({ day, timed }) => <HourColumn {...shared} day={day} key={dayKey(day)} timed={timed} />)}
      </div>
    </div>
  )
}
