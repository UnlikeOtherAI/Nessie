import type { FamPerson, FamPersonColour } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { userDisplayLabel } from '../../lib/user-display-label'
import { familyPerson, WHOLE_FAMILY } from '../shell'
import { entryPeople, type FamilyPerson, type WeekEntry } from './week'

/** The people an entry names, as they are drawn; none for the whole family's. */
export const entryFaces = (entry: WeekEntry, people: ReadonlyMap<string, FamilyPerson>): FamilyPerson[] =>
  entryPeople(entry).flatMap((userId) => {
    const person = people.get(userId)
    return person ? [person] : []
  })

/** The people an entry is for as discs, or the family's own when it is everyone's. */
export const entryDiscs = (faces: readonly FamilyPerson[]): FamPerson[] =>
  faces.length
    ? faces.map(({ colour, displayName, userId }) => familyPerson({ colour, displayName, userId }))
    : [WHOLE_FAMILY]

/** An entry is drawn in its person's colour; one for several people or everyone in the family's. */
export const entryColour = (faces: readonly FamilyPerson[]): FamPersonColour =>
  (faces.length === 1 ? faces[0]!.colour : 'family')

/**
 * What a calendar entry says, wherever it is drawn: its times, its title, and
 * the whole of it as one line for a screen reader. An entry from somebody's
 * own connected calendar says whose it is, and a busy block only "Busy".
 */
export const useEntryWords = (people: ReadonlyMap<string, FamilyPerson>, time: Intl.DateTimeFormat) => {
  const { t, i18n } = useTranslation('family-calendar')
  const list = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
  return (entry: WeekEntry, marked = false) => {
    const busy = entry.kind === 'event' && entry.title === undefined
    const moment = entry.kind === 'item' || entry.start.getTime() === entry.end.getTime()
    const start = entry.allDay ? t('allDay') : time.format(entry.start)
    const end = entry.allDay || moment ? undefined : time.format(entry.end)
    const when = end ? t('timeRange', { end, start }) : start
    const title = busy ? t('busy') : entry.title || t('untitled')
    const faces = entryFaces(entry, people)
    const owner = faces.length === 0 ? t('wholeFamily')
      : list.format(faces.map((person) => userDisplayLabel(person.displayName)))
    const source = entry.kind !== 'event' ? null
      : faces[0]?.self ? t('source.yours')
        : faces[0] ? t('source.theirs', { name: userDisplayLabel(faces[0].displayName) }) : null
    const state = entry.kind !== 'item' ? null : entry.done ? t('item.done') : t('item.toDo')
    const label = [marked ? t('entry.justAdded') : null, when, title, entry.location, owner, source, state,
      entry.clash ? t('clash') : null].filter(Boolean).join(', ')
    return { end, faces, label, start, title, when }
  }
}
