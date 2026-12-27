import type { MeResponse } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useUsers } from '../../../facades/users/hooks'
import { useFullTeamRoster } from '../../../facades/users/team-members'
import { userDisplayLabel } from '../../../lib/user-display-label'
import type { PersonOption } from '../../shared/PersonPicker'

/** Share and space access name the same people. A grant needs a local
 * principal, even when the working team's provider lists more members. */
export const useKnowledgePeople = (me: MeResponse | null, enabled: boolean) => {
  const { t } = useTranslation('knowledgeContent')
  const isUoa = me?.auth.providerType === 'uoa'
  const users = useUsers(enabled && !isUoa)
  const roster = useFullTeamRoster(me?.context.teamId ?? null, 'ACTIVE', enabled && isUoa)
  const people: PersonOption[] = isUoa
    ? (roster.data ?? []).flatMap(member => member.userId
        ? [{ id: member.userId, name: member.displayName ?? member.email ?? t('teamMember') }]
        : [])
    : (users.data ?? []).map(user => ({ id: user.id, name: userDisplayLabel(user.displayName) }))
  return { directory: isUoa ? roster : users, people }
}
