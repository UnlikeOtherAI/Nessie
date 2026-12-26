import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Popover } from '../../overlays/Popover'
import { EventCard } from '../team-calendar/EventCard'
import type { PlanEntry } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'

/**
 * Something from the person's own Google or Outlook calendar, whole. It has no
 * page here, because it is kept there: this is everything Nessie was given.
 */
export const ConnectedEventCard = ({ entry, anchorRef, words, onClose }: {
  entry: PlanEntry | null
  anchorRef: RefObject<HTMLElement | null>
  words: CalendarWords
  onClose: () => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const event = entry?.connected
  return (
    <Popover
      anchorRef={anchorRef}
      className="tcal-details rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
      label={entry?.title ?? t('kind.busy')} onClose={onClose} open={entry !== null} placement="bottom-start"
    >
      {entry ? (
        <div className="tcal-details-body">
          <EventCard full model={{
            title: entry.title, kind: entry.away ? 'away' : entry.free ? 'free' : 'busy', titled: true,
            when: words.when(entry.start, entry.end, entry.allDay), owner: t('connected.owner'),
            ...(entry.where ? { where: entry.where } : {}),
            ...(event?.online ? { online: true } : entry.where ? { online: false } : {}),
            people: event?.guests?.map((guest, index) => ({
              key: guest, name: guest, ...(event.guestReplies?.[index] ? { reply: event.guestReplies[index] } : {}),
            })) ?? [],
            ...(event?.moreGuests ? { more: event.moreGuests } : {}),
            note: t(entry.kind === 'off' ? 'connected.offNote' : 'connected.note'),
          }} />
        </div>
      ) : null}
    </Popover>
  )
}
