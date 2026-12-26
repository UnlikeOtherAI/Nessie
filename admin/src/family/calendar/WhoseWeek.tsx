import type { TeamCalendarRosterPerson } from '@nessie/schemas'
import { FamChoiceChips } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { firstName } from './names'
import type { FamilyPerson } from './week'

const EVERYONE = 'everyone'

/**
 * Whose week the page shows: Everyone, or one person, by name with a dot in
 * their colour. One person's week keeps the whole family's entries. The choice
 * is never remembered, so the page always opens on everyone and a forgotten
 * choice cannot make a busy week look free.
 */
export const WhoseWeek = ({ chosen, colours, onChoose, people }: {
  chosen: string | null
  colours: ReadonlyMap<string, FamilyPerson>
  onChoose: (userId: string | null) => void
  people: readonly TeamCalendarRosterPerson[]
}) => {
  const { t } = useTranslation('family-calendar')
  return (
    <FamChoiceChips
      chips={[
        { 'data-testid': 'fcal-whose-everyone', key: EVERYONE, label: t('whose.everyone') },
        ...people.map((person) => ({
          colour: colours.get(person.userId)?.colour,
          'data-testid': 'fcal-whose-person',
          key: person.userId,
          label: person.self ? t('people.you') : firstName(person.displayName),
        })),
      ]}
      chosen={chosen ?? EVERYONE}
      label={t('whose.label')}
      onChoose={(key) => onChoose(key === EVERYONE ? null : key)}
    />
  )
}
