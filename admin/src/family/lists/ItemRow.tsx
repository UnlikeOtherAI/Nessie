import { FamDisc, FamTickRow } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { familyPerson } from '../shell'
import { itemDay, type ListItem } from './list-model'
import type { FamilyPerson } from './useFamilyPeople'

export type DayFormats = { date: Intl.DateTimeFormat; time: Intl.DateTimeFormat }

/**
 * One item: the circle that ticks it, its words, the day it is for ("Today",
 * "Tomorrow 17:30", "Fri 21 Nov") and the person it is for. The circle and the
 * words are two buttons: one ticks, the other opens the item.
 */
export const ItemRow = ({ formats, item, now, onOpen, onToggle, person }: {
  formats: DayFormats
  item: ListItem
  now: Date
  onOpen: () => void
  onToggle: () => void
  person: FamilyPerson | undefined
}) => {
  const { t } = useTranslation('family-lists')
  const title = item.task.title ?? t('untitled')
  const ticked = item.state === 'ticked'
  const day = itemDay(item.task.dueDate, now)
  const date = day ? (day.relative ? t(`day.${day.relative}`) : formats.date.format(day.date)) : null
  const when = date && day?.time ? t('day.at', { date, time: formats.time.format(day.time) }) : date
  return (
    <li data-state={item.state}>
      <FamTickRow
        end={(
          <>
            {item.task.attachmentCount > 0
              ? <Icon className="flist-item-photo" name="image" title={t('item.hasPhoto')} /> : null}
            {person ? (
              <span title={t('item.for', { name: person.name })}>
                <FamDisc person={familyPerson({
                  colour: person.colour, displayName: person.name, userId: person.userId,
                })} />
              </span>
            ) : null}
          </>
        )}
        late={!ticked && day?.overdue}
        note={when}
        on={ticked}
        onOpen={onOpen}
        onToggle={onToggle}
        openLabel={t('item.open', { title })}
        tickLabel={t(ticked ? 'item.untick' : 'item.tick', { title })}
        title={title}
      />
    </li>
  )
}
