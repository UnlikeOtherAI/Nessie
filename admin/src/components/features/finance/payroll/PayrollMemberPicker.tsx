import { useFullTeamRoster } from '../../../../facades/users/team-members'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { RecipientBar } from '../../../shared/RecipientBar'
import { usePayrollCopy } from './shared'

export function PayrollMemberPicker({ teamId, value, onChange }: {
  teamId: string; value: string | null; onChange: (subject: string | null) => void
}) {
  const { t } = usePayrollCopy()
  const auth = useOptionalAuthSession()
  const roster = useFullTeamRoster(teamId, 'ACTIVE')
  if (roster.isError) return <div role="alert"><p>{t('membersUnavailable')}</p>
    <button type="button" className="admin-button admin-button-secondary" onClick={() => void roster.refetch()}>{t('retry')}</button></div>
  if (!roster.data) return <p role="status">{t('common:loading')}</p>
  return <RecipientBar single closeAfterSelection agents={[]} token={auth?.token ?? null}
    users={roster.data.filter(member => member.displayName || member.email).map(member => ({ id: member.uoaSub,
      displayName: member.displayName || member.email || '', email: member.email }))}
    recipients={value ? [{ id: value, kind: 'user' }] : []}
    label={t('member')} placeholder={t('findMember')} onChange={next => onChange(next.at(-1)?.id ?? null)} />
}
