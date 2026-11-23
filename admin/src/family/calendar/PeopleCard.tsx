import type { TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyCard, FamilyPicture } from '../shell'
import type { PersonColour } from '../../components/features/team-calendar/days'
import { personLine } from './week'

/**
 * Whose week this is: each person in their colour with their picture, and one
 * quiet line for anybody whose calendar is not drawn. Not an error: a person
 * who has connected nothing, or shares nothing, is an ordinary state.
 */
export const PeopleCard = ({ people, colours }: {
  people: TeamCalendarPerson[]
  colours: Map<string, PersonColour>
}) => {
  const { t } = useTranslation('family-calendar')
  const { token } = useAuthSession()
  return (
    <FamilyCard className="fcal-people" title={t('people.title')}>
      <ul className="fcal-people-list">
        {people.map((person) => {
          const name = person.self ? t('people.you') : userDisplayLabel(person.displayName)
          const line = person.self ? null : personLine(person)
          const note = line
            ? t(`people.${line}`, { name })
            : !person.self && person.sharing === 'busy' ? t('people.busyOnly') : null
          return (
            <li className="fcal-person" data-person-colour={colours.get(person.userId)} key={person.userId}>
              <span className="fcal-person-face">
                {/* The reader's own picture as they set it; everyone else's through the shared avatar. */}
                {person.self ? <FamilyPicture size={36} />
                  : <UserAvatar displayName={person.displayName} size={36} token={token} userId={person.userId} />}
              </span>
              <span className="fcal-person-text">
                <span className="fcal-person-name">{name}</span>
                {note ? <span className="fcal-person-note">{note}</span> : null}
              </span>
            </li>
          )
        })}
      </ul>
    </FamilyCard>
  )
}
