import { useTranslation } from 'react-i18next'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useOptionalAuthSession } from '../../providers/auth-session-context'
import type { PersonColour } from '../../components/features/team-calendar/days'
import type { WeekEntry } from './week'

export type EntryPerson = { userId: string; displayName: string | null; colour: PersonColour }

/**
 * One entry in the week: an event in its owner's colour with their picture, a
 * busy block that says only "Busy", or a dated item from the family's list.
 */
export const CalendarEntry = ({ entry, person, timeFormat }: {
  entry: WeekEntry
  person: EntryPerson | null
  timeFormat: Intl.DateTimeFormat
}) => {
  const { t } = useTranslation('family-calendar')
  const token = useOptionalAuthSession()?.token ?? null
  const busy = entry.kind === 'event' && entry.title === undefined
  const when = entry.allDay
    ? t('allDay')
    : entry.kind === 'item' || entry.start.getTime() === entry.end.getTime()
      ? timeFormat.format(entry.start)
      : t('timeRange', { start: timeFormat.format(entry.start), end: timeFormat.format(entry.end) })
  const title = busy ? t('busy') : entry.title || t('untitled')
  const owner = person ? userDisplayLabel(person.displayName) : t('wholeFamily')
  return (
    <div
      aria-label={[owner, when, title, entry.location, entry.clash ? t('clash') : null].filter(Boolean).join(', ')}
      className="fcal-entry"
      data-busy={busy ? '' : undefined}
      data-clash={entry.clash ? '' : undefined}
      data-done={entry.done ? '' : undefined}
      data-kind={entry.kind}
      data-person-colour={person?.colour ?? 'family'}
      role="listitem"
    >
      <span aria-hidden="true" className="fcal-entry-face">
        {person ? (
          <UserAvatar displayName={person.displayName} size={22} token={token} userId={person.userId} />
        ) : <span className="fcal-entry-family">{t('familyInitial')}</span>}
      </span>
      <span aria-hidden="true" className="fcal-entry-text">
        <span className="fcal-entry-when">{when}</span>
        <span className="fcal-entry-title">{title}</span>
        {entry.location ? <span className="fcal-entry-where">{entry.location}</span> : null}
        {entry.clash ? <span className="fcal-clash-tag">{t('clash')}</span> : null}
      </span>
    </div>
  )
}
