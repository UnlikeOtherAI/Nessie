import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmRecordPath, useCrmRecordSchema } from '../../../../facades/comms-crm/records'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { CrmRecordForm } from './CrmRecordForm'

export const CreateBusinessDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('commsCrm'); const navigate = useNavigate()
  const { me } = useAuthSession()
  const authorities = useCustomerAuthorities()
  const [pending, setPending] = useState(false)
  const teamId = me?.context.teamId ?? ''
  const authority = authorities.data?.authorities.find((row) => row.teamId === teamId)
  const scope = authority ? { kind: 'businesses' as const, provider: authority.provider, teamId } : null
  const query = useCrmRecordSchema(scope)
  return <Dialog dismissDisabled={pending} onClose={onClose} open title={t('businesses.add')}>
    <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
      {() => scope ? <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={query}>
        {() => query.data ? <CrmRecordForm key={`${teamId}:${scope.provider}`} onCreated={(id) => {
          onClose(); void navigate(crmRecordPath(scope, id))
        }} onPendingChange={setPending} schema={query.data} /> : null}
      </QueryState> : <Link className="text-sm text-[color:var(--lnk)] underline" onClick={onClose} to="/comms/crm-settings">
        {t('create.noCrm')}
      </Link>}
    </QueryState>
  </Dialog>
}
