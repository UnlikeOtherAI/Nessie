import { useDraggable } from '@dnd-kit/core'
import { openPlaces, type NessieCalendarEvent } from '@nessie/schemas'
import { Car, MapPin } from 'lucide-react'

import { dayKey } from '../team-calendar/days'
import type { ShiftRowsBy } from './calendar-address'
import { entryLook, KindIcon, Marks } from './EntryChip'
import { PeopleFaces, StandingMark, standingOf, type Teammate } from './PeopleFaces'
import { whereOf } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'

/** What is dragged across the board: the event, and the cell it was picked up from. */
export type BoardDragged = { event: NessieCalendarEvent; row: string; day: Date }

export type ShiftCardProps = {
  event: NessieCalendarEvent
  /** The journeys of this shift, told on its card instead of beside it. */
  journeys: readonly NessieCalendarEvent[]
  row: string
  by: ShiftRowsBy
  day: Date
  people: readonly Teammate[]
  words: CalendarWords
  warning?: string | undefined
  movable: boolean
  onOpen: (event: NessieCalendarEvent) => void
}

/** The day's part of an event that runs through the night: from midnight, or until it. */
export const hoursOn = (event: Pick<NessieCalendarEvent, 'start' | 'end' | 'allDay'>, day: Date, words: CalendarWords): string => {
  if (event.allDay) return words.t('allDay')
  const start = new Date(event.start)
  const end = new Date(event.end)
  if (dayKey(start) !== dayKey(day)) return words.t('until', { time: words.time.format(end) })
  return words.between(start, end)
}

/** A shift on the board: its hours, what it is, and the two things its row does not already say. */
export const ShiftCard = ({
  event, journeys, row, by, day, people, words, warning, movable, onOpen,
}: ShiftCardProps) => {
  const { t } = words
  const drag = useDraggable({
    id: `${row}:${dayKey(day)}:${event.id}`, data: { event, row, day } satisfies BoardDragged, disabled: !movable,
  })
  const missing = openPlaces(event)
  const where = by === 'place' ? undefined : whereOf(event)
  const what = by === 'project' ? undefined : event.project?.name
  const crew = by === 'crew' || by === 'person' ? undefined : event.crew?.name
  const travel = journeys.reduce((total, journey) =>
    total + (Date.parse(journey.end) - Date.parse(journey.start)) / 60_000, 0)
  const standing = by === 'person' ? standingOf(event, row) : null
  return (
    <button
      {...(movable ? drag.listeners : {})}
      className="cal-shift" data-dragging={drag.isDragging ? '' : undefined} data-movable={movable ? '' : undefined}
      onClick={() => onOpen(event)} ref={drag.setNodeRef} type="button" {...entryLook(event, event.crew?.colour)}
    >
      <span className="cal-shift-top">
        <span className="cal-time">{hoursOn(event, day, words)}</span>
        <StandingMark standing={standing} />
        <Marks open={missing > 0 ? t('mark.open', { count: missing }) : undefined} warning={warning} />
      </span>
      <span className="cal-shift-title">
        {event.kind === 'shift' ? null : <KindIcon kind={event.away ? 'off' : event.kind} />}<span className="cal-title">{event.title}</span>
      </span>
      {what ? <span className="cal-shift-note">{what}</span> : null}
      {where ? <span className="cal-shift-note"><MapPin aria-hidden="true" size={11} strokeWidth={2} />{where}</span> : null}
      {crew ? <span className="cal-shift-note">{crew}</span> : null}
      {travel > 0 ? <span className="cal-shift-note"><Car aria-hidden="true" size={11} strokeWidth={2} />{t('travelTime', { time: words.duration(travel) })}</span> : null}
      <PeopleFaces event={event} leave={by === 'person' ? row : undefined} nameOf={words.nameOf} people={people} />
      {event.draft ? <span className="cal-sr">{t('draft')}</span> : null}
    </button>
  )
}
