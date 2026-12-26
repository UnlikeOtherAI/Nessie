import type { NessieCalendar } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useSetPlanners } from '../../../facades/team-calendar/schedule'
import { claimError } from '../../../lib/claimed-errors'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { TabBar } from '../../primitives/TabBar'
import { FormError } from '../../shared/FormActions'
import { RecipientBar } from '../../shared/RecipientBar'
import type { Teammate } from './PeopleFaces'
import type { CalendarWords } from './useCalendarWords'

const Planners = ({ calendar, people, words }: {
  calendar: NessieCalendar
  people: readonly Teammate[]
  words: CalendarWords
}) => {
  const { t } = useTranslation('calendarPlan')
  const { me, token } = useAuthSession()
  const save = useSetPlanners()
  const name = words.calendarName(calendar)
  const planners = (save.isPending ? save.variables.planners : calendar.planners) ?? { only: false, userIds: [] }
  const set = (next: typeof planners) =>
    save.mutate({ calendarId: calendar.id, planners: next }, { onError: claimError })
  return (
    <li className="cal-planners">
      <span className="cal-title">{name}</span>
      <TabBar ariaLabel={t('planners.who', { name })} items={(['all', 'only'] as const).map((value) => ({ label: t(`planners.${value}`), value }))}
        onChange={(value) => set({ ...planners, only: value === 'only' })} role="radiogroup" value={planners.only ? 'only' : 'all'} />
      {planners.only ? (
        <RecipientBar agents={[]} label={t('field.who')} placeholder={t('field.addPerson')} token={token}
          onChange={(next) => {
            const userIds = next.filter((entry) => entry.kind === 'user').map((entry) => entry.id)
            // A calendar always keeps somebody who can change it.
            if (userIds.length > 0) set({ only: true, userIds })
          }}
          recipients={planners.userIds.map((id) => ({ id, kind: 'user' as const }))}
          self={me ? { label: t('you'), userId: me.user.id } : null}
          users={people.map((person) => ({ id: person.userId, displayName: userDisplayLabel(person.displayName) }))} />
      ) : null}
      {save.isError ? <FormError>{formErrorMessage(save.error, t('problem.failed'))}</FormError> : null}
    </li>
  )
}

/** Who may change each of the team's calendars. Everybody may, until somebody narrows it. */
export const CalendarPlanners = ({ calendars, people, words }: {
  calendars: readonly NessieCalendar[]; people: readonly Teammate[]; words: CalendarWords
}) => {
  const { t } = useTranslation('calendarPlan')
  const team = calendars.filter((calendar) => calendar.kind === 'team' && calendar.canChange)
  if (team.length === 0) return null
  return (
    <section aria-labelledby="cal-planners-title" className="cal-planners-section">
      <h2 className="cal-plan-title" id="cal-planners-title">{t('planners.title')}</h2>
      <p className="cal-row-note">{t('planners.help')}</p>
      <ul className="cal-planners-list">
        {team.map((calendar) => <Planners calendar={calendar} key={calendar.id} people={people} words={words} />)}
      </ul>
    </section>
  )
}
