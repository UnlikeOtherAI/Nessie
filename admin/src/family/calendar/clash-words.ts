import { useTranslation } from 'react-i18next'

import { firstName } from './names'
import { clashesOf, type Clash, type FamilyPerson, type WeekEntry } from './week'

/**
 * Two things at once for one person, in a sentence that names them, the two
 * entries and the time they share. Null when the reader may know neither
 * entry's name. `title` is what one entry of a pair stands against, for its row.
 */
export const useClashWords = ({ child, people, selfId, time }: {
  /** The reader is a child, and is spoken to as one. */
  child: boolean
  people: ReadonlyMap<string, FamilyPerson>
  selfId: string | null
  time: Intl.DateTimeFormat
}) => {
  const { t } = useTranslation('family-calendar')
  // A busy block has no title to say: its owner shows the family only that they are busy.
  const said = (entry: WeekEntry): string | null =>
    (entry.kind === 'event' && entry.title === undefined ? null : entry.title || t('untitled'))

  const sentence = (clash: Clash): string | null => {
    const first = said(clash.first)
    const second = said(clash.second)
    if (!first && !second) return null
    const range = { end: time.format(clash.end), start: time.format(clash.start) }
    const you = clash.userId === selfId
    const name = firstName(people.get(clash.userId)?.displayName ?? null)
    if (first && second) {
      if (!you) return t('clashLine', { first, name, second, ...range })
      return child ? t('clashLineYouChild', { first, second, ...range }) : t('clashLineYou', { first, second, ...range })
    }
    const title = first ?? second
    if (!you) return t('clashBusy', { name, title, ...range })
    return child ? t('clashBusyYouChild', { title, ...range }) : t('clashBusyYou', { title, ...range })
  }

  return {
    /** Every clash of the day once, in words; of one person's when `who` is given. */
    sentences: (entries: readonly WeekEntry[], who: string | null = null): string[] => [
      ...new Set(clashesOf(entries).filter((clash) => !who || clash.userId === who)
        .flatMap((clash) => sentence(clash) ?? [])),
    ],
    /** "Overlaps Football", for the row of an entry that clashes. */
    against: (entry: WeekEntry, entries: readonly WeekEntry[]): string | undefined => {
      if (!entry.clash) return undefined
      const clash = clashesOf(entries).find(({ first, second }) => first.key === entry.key || second.key === entry.key)
      const other = clash && said(clash.first.key === entry.key ? clash.second : clash.first)
      return other ? t('overlaps', { title: other }) : t('clash')
    },
  }
}
