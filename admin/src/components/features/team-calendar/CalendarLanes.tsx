import type { NessieCalendar, NessieCalendarEvent } from '@nessie/schemas'
import { Plus } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import type { CalendarLane } from './availability'

/**
 * The team's and the projects' calendars kept in Nessie, one row each above
 * the people (docs/standards/nessie-calendars.md). A block is an event with
 * its title: hovering shows its card, pressing its details, and the plus adds
 * one where the reader may: a team's calendar can be left to its planners.
 */
export const CalendarLanes = ({ lanes, bind, nameOf, onAdd }: {
  lanes: readonly CalendarLane[]
  nameOf: (calendar: NessieCalendar) => string
  /** What an event's block spreads to show its card and its details. */
  bind: (calendar: NessieCalendar, event: NessieCalendarEvent) => ComponentProps<'button'>
  onAdd: (calendar: NessieCalendar) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  return (
    <>
      {lanes.map(({ calendar, blocks }) => {
        const name = nameOf(calendar)
        return (
          <div className="tcal-row tcal-calendar-row" data-calendar-kind={calendar.kind} key={calendar.id} role="row">
            <div className="tcal-who" role="rowheader">
              <span className="tcal-who-text">
                <span className="tcal-calendar-name">{name}</span>
                <span className="tcal-who-note">{t(`nessie.kind.${calendar.kind}`)}</span>
              </span>
              {calendar.canChange ? (
                <button
                  aria-label={t('nessie.addEventTo', { name })}
                  className="admin-button tcal-calendar-add"
                  onClick={() => onAdd(calendar)}
                  title={t('nessie.addEventTo', { name })}
                  type="button"
                >
                  <Plus aria-hidden="true" size={16} strokeWidth={1.8} />
                </button>
              ) : null}
            </div>
            <div className="tcal-lane" role="cell">
              {blocks.map((block) => (
                <button
                  aria-label={[name, block.event.title, block.event.location].filter(Boolean).join(', ')}
                  className="tcal-block tcal-calendar-event"
                  data-kind={block.event.away ? 'away' : 'busy'}
                  data-titled=""
                  key={block.key}
                  {...bind(calendar, block.event)}
                  style={{ left: `${block.left}%`, width: `${block.width}%` }}
                  type="button"
                >
                  <span aria-hidden="true" className="tcal-block-text">{block.event.title}</span>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </>
  )
}
