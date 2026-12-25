import { useTranslation } from 'react-i18next'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { identityRingRadius } from '../../lib/identity-shape'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useOptionalAuthSession } from '../../providers/auth-session-context'
import { entryPeople, type FamilyPerson, type WeekEntry } from './week'

export type EntryPerson = FamilyPerson

/** The most faces an entry for several people draws; the names are all in its label. */
const FACES = 4

/** The people an entry names, as they are drawn; none for the whole family's. */
/** A person's face inside a ring of their colour, in the shape every picture of a person has. */
export const EntryFace = ({ person, size, token }: { person: EntryPerson; size: number; token: string | null }) => (
  <span className="fcal-face" data-person-colour={person.colour} style={{ borderRadius: identityRingRadius(size, 2) }}>
    <UserAvatar displayName={person.displayName} size={size} token={token} userId={person.userId} />
  </span>
)

export const entryFaces = (entry: WeekEntry, people: ReadonlyMap<string, EntryPerson>): EntryPerson[] =>
  entryPeople(entry).flatMap((userId) => {
    const person = people.get(userId)
    return person ? [person] : []
  })

/**
 * One row of the calendar: when, what, where, and the faces of the people it
 * is for. The colour is on the faces and never on the row, because an entry
 * for three people has no one colour. An entry from somebody's own connected
 * calendar is quieter and says whose it is; a busy block says only "Busy"; a
 * dated to-do carries a tick. With `onOpen` the row is a button.
 */
export const CalendarEntry = ({ entry, marked = false, onOpen, people, timeFormat }: {
  entry: WeekEntry
  /** Just added: drawn marked until the next press, so the eye finds it. */
  marked?: boolean
  onOpen?: () => void
  people: ReadonlyMap<string, EntryPerson>
  timeFormat: Intl.DateTimeFormat
}) => {
  const { t, i18n } = useTranslation('family-calendar')
  const token = useOptionalAuthSession()?.token ?? null
  const busy = entry.kind === 'event' && entry.title === undefined
  const when = entry.allDay
    ? t('allDay')
    : entry.kind === 'item' || entry.start.getTime() === entry.end.getTime()
      ? timeFormat.format(entry.start)
      : t('timeRange', { start: timeFormat.format(entry.start), end: timeFormat.format(entry.end) })
  const title = busy ? t('busy') : entry.title || t('untitled')
  const faces = entryFaces(entry, people)
  const owner = faces.length === 0 ? t('wholeFamily')
    : new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
      .format(faces.map((person) => userDisplayLabel(person.displayName)))
  // Somebody's own calendar is read here and changed where it lives; the row says whose.
  const source = entry.kind !== 'event' ? null
    : faces[0]?.self ? t('source.yours')
      : faces[0] ? t('source.theirs', { name: userDisplayLabel(faces[0].displayName) }) : null
  const state = entry.kind !== 'item' ? null : entry.done ? t('item.done') : t('item.toDo')
  const label = [marked ? t('entry.justAdded') : null, when, title, entry.location, owner, source, state,
    entry.clash ? t('clash') : null]
    .filter(Boolean).join(', ')
  const body = (
    <>
      <span aria-hidden="true" className="fcal-entry-when">{when}</span>
      <span aria-hidden="true" className="fcal-entry-text">
        <span className="fcal-entry-title">
          {entry.kind === 'item' ? <span className="fcal-entry-tick" data-done={entry.done ? '' : undefined} /> : null}
          {title}
        </span>
        {entry.location ? <span className="fcal-entry-where">{entry.location}</span> : null}
        {source ? <span className="fcal-entry-source">{source}</span> : null}
      </span>
      <span aria-hidden="true" className="fcal-entry-faces">
        {faces.length === 0 ? <span className="fcal-entry-family">{t('entry.everyone')}</span>
          : faces.slice(0, FACES).map((person) => (
            <EntryFace key={person.userId} person={person} size={26} token={token} />
          ))}
      </span>
    </>
  )
  const shared = {
    'aria-label': label,
    className: 'fcal-entry',
    'data-busy': busy ? '' : undefined,
    'data-clash': entry.clash ? '' : undefined,
    'data-done': entry.done ? '' : undefined,
    'data-kind': entry.kind,
    'data-marked': marked ? '' : undefined,
  }
  return (
    <div role="listitem">
      {onOpen
        ? <button {...shared} data-testid="fcal-entry" onClick={onOpen} type="button">{body}</button>
        : <div {...shared}>{body}</div>}
    </div>
  )
}
