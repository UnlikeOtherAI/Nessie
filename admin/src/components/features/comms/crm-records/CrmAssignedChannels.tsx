import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useRecordAssignments, type AssignmentTarget } from '../../../../facades/comms-contacts/assignment'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { EmptyState } from '../../../shared/EmptyState'
import { Row, RowList } from '../../../shared/RowList'

/** The reverse doorway from a CRM person or business to its observed Clients identities. */
export const CrmAssignedChannels = ({ target, teamId }: {
  target: AssignmentTarget
  teamId: string
}) => {
  const { t } = useTranslation('commsCrm')
  const { me } = useAuthSession()
  const selected = me?.context.teamId === teamId
  const assignments = useRecordAssignments({ ...target, teamId }, selected)
  const rows = assignments.data?.identities ?? []
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('assignment.recordAddresses')}</h3>
      {!selected ? (
        <EmptyState>{t('assignment.switchTeamView')}</EmptyState>
      ) : assignments.isPending ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('assignment.loadingAddresses')}</p>
      ) : assignments.isError ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span>{t('assignment.recordAddressesFailed')}</span>
          <button className="admin-button admin-button-secondary admin-button-compact" type="button"
            onClick={() => void assignments.refetch()}>{t('contact.retry')}</button>
        </div>
      ) : rows.length ? (
        <RowList label={t('assignment.recordAddresses')}>
          {rows.map((row) => (
            <Row key={row.id} title={row.senderKey}
              subtitle={row.senderLabel && row.senderLabel !== row.senderKey ? row.senderLabel : undefined}
              trailing={<Link className="admin-button admin-button-secondary admin-button-compact"
                to={`/comms/customers/${encodeURIComponent(row.contactId)}?assign=${encodeURIComponent(row.id)}`}>
                {t('assignment.change')}
              </Link>} />
          ))}
        </RowList>
      ) : <EmptyState action={<Link className="admin-button admin-button-secondary admin-button-compact"
        to="/comms/customers">{t('assignment.viewContacts')}</Link>}>
        {t('assignment.noRecordAddresses')}
      </EmptyState>}
    </section>
  )
}
