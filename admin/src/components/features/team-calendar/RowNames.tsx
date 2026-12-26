import type { NessieCalendar } from '@nessie/schemas'
import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import type { AvailabilityRow } from './availability'

/** The name at the start of a row of the Team page, the same over hours, days and a month. */
export const RowName = ({ children }: { children: ReactNode }) => (
  <div className="tcal-who" role="rowheader">{children}</div>
)

/** A person: their picture, and their name, which opens their week. */
export const PersonRowName = ({ row, name, notes, onOpen }: {
  row: Pick<AvailabilityRow, 'userId' | 'displayName'>
  name: string
  /** What is said under the name; `title` adds what it means. */
  notes: readonly { text: string; title?: string }[]
  onOpen: (userId: string) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const { token } = useAuthSession()
  return (
    <RowName>
      <UserAvatar displayName={row.displayName} size={28} token={token} userId={row.userId} />
      <span className="tcal-who-text">
        <button className="tcal-who-name" onClick={() => onOpen(row.userId)} title={t('row.openWeek', { name })} type="button">
          {name}
        </button>
        {notes.map(({ text, title }) => <span className="tcal-who-note" key={text} title={title}>{text}</span>)}
      </span>
    </RowName>
  )
}

/** Free for all, and how many of the people on screen it counts. */
export const FreeRowName = ({ checked, total }: { checked: number; total: number }) => {
  const { t } = useTranslation('teamCalendar')
  return (
    <RowName>
      <span className="tcal-who-text">
        <span className="tcal-free-title">{t('freeTime.title')}</span>
        {checked < total ? <span className="tcal-who-note">{t('freeTime.checked', { checked, total })}</span> : null}
      </span>
    </RowName>
  )
}

/** A calendar kept in Nessie, with the plus that adds an event where the reader may. */
export const CalendarRowName = ({ calendar, name, onAdd }: {
  calendar: NessieCalendar; name: string; onAdd: (calendar: NessieCalendar) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  return (
    <RowName>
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
    </RowName>
  )
}
