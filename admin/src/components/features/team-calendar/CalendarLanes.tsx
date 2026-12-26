import type { NessieCalendar, NessieCalendarEvent } from '@nessie/schemas'
import type { ComponentProps } from 'react'

import type { CalendarLane } from './availability'
import { CalendarRowName } from './RowNames'

/**
 * The team's and the projects' calendars kept in Nessie, one row each above
 * the people (docs/standards/nessie-calendars.md). A block is an event with
 * its title: hovering shows its card, pressing its details, and the plus adds
 * one where the reader may: a team's calendar can be left to its planners.
 */
export const CalendarLanes = ({ lanes, bind, nameOf, titleOf, onAdd }: {
  lanes: readonly CalendarLane[]
  nameOf: (calendar: NessieCalendar) => string
  titleOf: (event: NessieCalendarEvent) => string
  /** What an event's block spreads to show its card and its details. */
  bind: (calendar: NessieCalendar, event: NessieCalendarEvent) => ComponentProps<'button'>
  onAdd: (calendar: NessieCalendar) => void
}) => (
    <>
      {lanes.map(({ calendar, blocks }) => {
        const name = nameOf(calendar)
        return (
          <div className="tcal-row tcal-calendar-row" data-calendar-kind={calendar.kind} key={calendar.id} role="row">
            <CalendarRowName calendar={calendar} name={name} onAdd={onAdd} />
            <div className="tcal-lane" role="cell">
              {blocks.map((block) => (
                <button
                  aria-label={[name, titleOf(block.event), block.event.location].filter(Boolean).join(', ')}
                  className="tcal-block tcal-calendar-event"
                  data-kind={block.event.away ? 'away' : 'busy'}
                  data-titled=""
                  key={block.key}
                  {...bind(calendar, block.event)}
                  style={{ left: `${block.left}%`, width: `${block.width}%` }}
                  type="button"
                >
                  <span aria-hidden="true" className="tcal-block-text">{titleOf(block.event)}</span>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </>
)
