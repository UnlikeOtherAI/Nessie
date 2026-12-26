import { useMemo, useState, type CSSProperties } from 'react'
import {
  DndContext, MouseSensor, pointerWithin, TouchSensor, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core'
import type { NessieCalendarEvent, NessieEventPatch, PlannedTime } from '@nessie/schemas'
import { Plus } from 'lucide-react'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import { dayKey } from '../team-calendar/days'
import type { ShiftRowsBy } from './calendar-address'
import type { Teammate } from './PeopleFaces'
import { ShiftCard, type BoardDragged } from './ShiftCard'
import { cellChange, eventOnDay, NONE_ROW, OPEN_ROW, type ShiftRow } from './shift-rows'
import type { CalendarWords } from './useCalendarWords'

export type BoardShared = {
  rows: readonly ShiftRow[]
  by: ShiftRowsBy
  people: readonly Teammate[]
  words: CalendarWords
  warnings: ReadonlyMap<string, string>
  todayKey: string
  canPlan: boolean
  movable: (event: NessieCalendarEvent) => boolean
  hours: ReadonlyMap<string, PlannedTime>
  onOpen: (event: NessieCalendarEvent) => void
  /** Start a shift in this cell. */
  onAdd: (row: string, day: Date) => void
  onRow: (row: ShiftRow) => void
}

/** A shift's own journeys are told on its card, so only journeys of their own stand by themselves. */
export const cardsOf = (events: readonly NessieCalendarEvent[]) => {
  const shifts = new Set(events.filter((event) => !event.shiftId).map((event) => event.id))
  return events.filter((event) => !event.shiftId || !shifts.has(event.shiftId))
    .map((event) => ({ event, journeys: events.filter((journey) => journey.shiftId === event.id) }))
}

export const RowName = ({ row, by, words, hours, onRow }: { row: ShiftRow } & Pick<BoardShared, 'by' | 'words' | 'hours' | 'onRow'>) => {
  const { token } = useAuthSession()
  const { t } = words
  if (row.key === OPEN_ROW || row.key === NONE_ROW) {
    return (
      <div className="cal-who" data-row={row.key}>
        <span className="cal-who-name">{t(row.key === OPEN_ROW ? 'rows.open' : `rows.none.${by}`)}</span>
        {row.key === OPEN_ROW ? <span className="cal-who-note">
          {row.events.length === 0 ? t('rows.allTaken')
            : t('rows.openCount', { count: row.events.filter((event) => !event.shiftId).length })}</span> : null}
      </div>
    )
  }
  const time = by === 'person' ? hours.get(row.key) : undefined
  const planned = time ? time.workMinutes + time.travelMinutes : 0
  return (
    <div className="cal-who">
      {row.userId ? <UserAvatar displayName={row.name} size={24} token={token} userId={row.userId} /> : null}
      <span className="cal-who-text">
        <button className="cal-who-name" onClick={() => onRow(row)} type="button">
          {row.userId ? words.nameOf({ displayName: row.name, ...(row.self ? { self: true } : {}) }) : row.name}
        </button>
        {time && (planned > 0 || time.hoursMinutes) ? (
          <span className="cal-who-note" data-over={time.hoursMinutes !== null && planned > time.hoursMinutes ? '' : undefined}>
            {time.hoursMinutes
              ? t('rows.hours', { planned: words.duration(planned), hours: words.duration(time.hoursMinutes) })
              : words.duration(planned)}
          </span>
        ) : null}
      </span>
    </div>
  )
}

const Cell = ({ row, day, by, people, words, warnings, canPlan, movable, onOpen, onAdd, todayKey }: BoardShared & {
  row: ShiftRow; day: Date
}) => {
  const key = dayKey(day)
  const drop = useDroppable({ id: `${row.key}|${key}`, data: { row: row.key, day } })
  const cards = cardsOf(row.events.filter((event) => eventOnDay(event, day)))
  return (
    <div className="cal-board-cell" data-over={drop.isOver ? '' : undefined} data-today={key === todayKey ? '' : undefined} ref={drop.setNodeRef}>
      {cards.map(({ event, journeys }) => (
        <ShiftCard by={by} day={day} event={event} journeys={journeys} key={event.id} movable={movable(event)}
          onOpen={onOpen}
          people={people} row={row.key} warning={warnings.get(event.id)} words={words} />
      ))}
      {canPlan ? (
        <button aria-label={words.t('rows.add', { day: words.long.format(day) })} className="cal-board-add" onClick={() => onAdd(row.key, day)} type="button">
          <Plus aria-hidden="true" size={14} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  )
}

/**
 * A week of shifts: who or what down the side, days across, and what still
 * needs people on the first row. A shift is dragged to another day, or to
 * another row to hand it over.
 */
export const ShiftBoard = ({ days, onChange, onDay, ...shared }: BoardShared & {
  days: readonly Date[]
  onChange: (event: NessieCalendarEvent, patch: Partial<NessieEventPatch>) => void
  onDay: (day: Date) => void
}) => {
  const { rows, by, words, todayKey } = shared
  const [dragging, setDragging] = useState(false)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  )
  const counts = useMemo(() => days.map((day) =>
    new Set(rows.flatMap((row) => row.events.filter((event) => event.kind === 'shift' && eventOnDay(event, day)).map((event) => event.id))).size),
  [days, rows])
  return (
    <DndContext
      collisionDetection={pointerWithin} sensors={sensors}
      onDragCancel={() => setDragging(false)}
      onDragEnd={({ active, over }) => {
        setDragging(false)
        const picked = active.data.current as BoardDragged | undefined
        const onto = over?.data.current as { row: string; day: Date } | undefined
        const patch = picked && onto ? cellChange(picked.event, picked, onto, by) : null
        if (picked && patch) onChange(picked.event, patch)
      }}
      onDragStart={() => setDragging(true)}
    >
      <div className="cal-board" data-dragging={dragging ? '' : undefined} style={{ '--cal-days': days.length } as CSSProperties}>
        <div className="cal-board-row cal-board-head">
          <span className="cal-who" />
          {days.map((day, index) => (
            <button aria-label={words.t('openDay', { day: words.long.format(day) })} className="cal-day-head" data-today={dayKey(day) === todayKey ? '' : undefined}
              key={dayKey(day)} onClick={() => onDay(day)} type="button">
              <span className="cal-day-open">
                <span className="cal-day-name">{words.weekday.format(day)}</span><span className="cal-day-date">{day.getDate()}</span>
              </span>
              <span className="cal-day-free">{counts[index] ? words.t('rows.shifts', { count: counts[index] }) : ''}</span>
            </button>
          ))}
        </div>
        {rows.map((row) => (
          <div className="cal-board-row" data-row={row.key === OPEN_ROW ? 'open' : undefined} key={row.key}>
            <RowName by={by} hours={shared.hours} onRow={shared.onRow} row={row} words={words} />
            {days.map((day) => <Cell {...shared} day={day} key={dayKey(day)} row={row} />)}
          </div>
        ))}
      </div>
    </DndContext>
  )
}
