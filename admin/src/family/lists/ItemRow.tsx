import { faCheck, faImage } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { itemDay, type ListItem } from './list-model'
import type { FamilyPerson } from './useFamilyPeople'

export type DayFormats = { date: Intl.DateTimeFormat; time: Intl.DateTimeFormat }

/** "Today", "Tomorrow 17:30", "Fri 21 Nov": the day an item is for, in the reader's language. */
export const ItemDayLabel = ({ dueDate, formats, now }: { dueDate: string | null; formats: DayFormats; now: Date }) => {
  const { t } = useTranslation('family-lists')
  const day = itemDay(dueDate, now)
  if (!day) return null
  const date = day.relative ? t(`day.${day.relative}`) : formats.date.format(day.date)
  return (
    <span className="flist-item-day" data-overdue={day.overdue ? '' : undefined}>
      {day.time ? t('day.at', { date, time: formats.time.format(day.time) }) : date}
    </span>
  )
}

/**
 * One item: a large tick circle, its text, its day when it has one, and the
 * person it is for in their colour. The tick and the text are two buttons:
 * the circle ticks, the rest opens the item.
 */
export const ItemRow = ({ formats, item, now, onOpen, onToggle, person, token }: {
  formats: DayFormats
  item: ListItem
  now: Date
  onOpen: () => void
  onToggle: () => void
  person: FamilyPerson | undefined
  token: string | null
}) => {
  const { t } = useTranslation('family-lists')
  const title = item.task.title ?? t('untitled')
  const ticked = item.state === 'ticked'
  return (
    <li className="flist-item" data-state={item.state}>
      <button
        aria-checked={ticked}
        aria-label={t(ticked ? 'item.untick' : 'item.tick', { title })}
        className="flist-tick"
        onClick={onToggle}
        role="checkbox"
        type="button"
      >
        <FontAwesomeIcon icon={faCheck} />
      </button>
      <button aria-label={t('item.open', { title })} className="flist-item-body" onClick={onOpen} type="button">
        <span className="flist-item-title">{title}</span>
        <span className="flist-item-meta">
          <ItemDayLabel dueDate={item.task.dueDate} formats={formats} now={now} />
          {item.task.attachmentCount > 0 ? (
            <FontAwesomeIcon aria-label={t('item.hasPhoto')} className="flist-item-photo" icon={faImage} />
          ) : null}
        </span>
      </button>
      {person ? (
        <span className="flist-item-person" data-person-colour={person.colour} title={t('item.for', { name: person.name })}>
          <UserAvatar displayName={person.name} size={30} token={token} userId={person.userId} />
        </span>
      ) : null}
    </li>
  )
}
