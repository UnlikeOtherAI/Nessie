import { useTranslation } from 'react-i18next'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { useSmsAction } from '../../../facades/sms/hooks'
import { useFullTeamRoster } from '../../../facades/users/team-members'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

export function useNumberOwner(number: SmsNumber) {
  const { t } = useTranslation('sms')
  const { me, token } = useAuthSession()
  const roster = useFullTeamRoster(number.teamId, 'ACTIVE', number.canManage)
  const action = useSmsAction()
  const meInTeam = roster.data?.find((person) => person.userId === me?.user.id)
  const owner = number.personalOwnerSubject
  const label = owner ? t('numberPersonalOwner', {
    name: number.personalOwnerName ?? t('memberUnavailable'),
  }) : t('numberTeamOwner')
  const setOwner = (subject: string | null) => {
    if (!number.canManage || !number.teamId || action.isPending || subject === owner) return
    if (subject && (owner || !roster.data?.some(person => person.uoaSub === subject))) return
    action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/owner',
      body: { ownerSubject: subject, revision: number.revision } })
  }
  const locked = Boolean(owner)
  const people = (roster.data ?? []).filter((person) => person.uoaSub !== meInTeam?.uoaSub)
    .map((person) => ({ id: person.uoaSub,
      uoaSub: person.uoaSub, displayName: person.displayName ?? person.uoaSub,
      email: person.email }))

  return { t, roster, me, token, action, meInTeam, label, locked, people, setOwner }
}
