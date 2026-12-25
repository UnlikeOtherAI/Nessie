import type { TeamCalendarRosterPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { FamilyPerson } from './week'

/** The first word of a name: a family calls its people by it. */
export const firstName = (displayName: string | null): string => userDisplayLabel(displayName).split(/\s+/u)[0] ?? ''

/**
 * Whose week the page shows: Everyone, or one person, by their face in their
 * colour. One person's week keeps the whole family's entries. The choice is
 * never remembered, so the page always opens on everyone and a forgotten
 * choice cannot make a busy week look free.
 */
export const WhoseWeek = ({ chosen, colours, onChoose, people }: {
  chosen: string | null
  colours: ReadonlyMap<string, FamilyPerson>
  onChoose: (userId: string | null) => void
  people: readonly TeamCalendarRosterPerson[]
}) => {
  const { t } = useTranslation('family-calendar')
  const { token } = useAuthSession()
  return (
    <div aria-label={t('whose.label')} className="fcal-whose" role="radiogroup">
      <button aria-checked={chosen === null} className="fcal-whose-choice" data-person-colour="family"
        data-testid="fcal-whose-everyone" onClick={() => onChoose(null)} role="radio" type="button">
        {t('whose.everyone')}
      </button>
      {people.map((person) => (
        <button aria-checked={chosen === person.userId} className="fcal-whose-choice"
          data-person-colour={colours.get(person.userId)?.colour} data-testid="fcal-whose-person" key={person.userId}
          onClick={() => onChoose(person.userId)} role="radio" type="button">
          <UserAvatar displayName={person.displayName} size={28} token={token} userId={person.userId} />
          {person.self ? t('people.you') : firstName(person.displayName)}
        </button>
      ))}
    </div>
  )
}
