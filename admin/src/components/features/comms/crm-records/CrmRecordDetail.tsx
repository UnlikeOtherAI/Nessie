import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import type { CrmRecordKind } from '@nessie/schemas'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmFieldsPath, useCrmRecordDetail } from '../../../../facades/comms-crm/records'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CrmRecordForm } from './CrmRecordForm'

export const CrmRecordDetail = ({ kind }: { kind: CrmRecordKind }) => {
  const { t } = useTranslation('commsCrm')
  const { provider, teamId, recordId } = useParams()
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.provider === provider
    && (row.teamId === teamId || (kind === 'contacts' && row.externalTeamId === teamId)))
  const scope = authority ? { kind, provider: authority.provider, teamId: authority.teamId } : null
  const query = useCrmRecordDetail(scope, recordId ?? '')
  const detail = query.isSuccess ? query.data : null
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader actions={scope ? [{ id: 'record-fields', kind: 'link', href: crmFieldsPath(kind, scope.teamId),
      label: t('fields.title'), priority: 60 }] : undefined}
      title={detail?.record.displayName ?? t(kind === 'businesses' ? 'businesses.detail' : 'detail.title')} />
    <PageBody><QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
      {() => scope ? <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={query}>
        {() => detail ? <CrmRecordForm key={`${kind}:${scope.provider}:${scope.teamId}:${detail.record.id}`}
          record={detail.record} schema={detail.schema} /> : null}
      </QueryState> : <EmptyState>{t('detail.unavailable')}</EmptyState>}
    </QueryState></PageBody>
  </div>
}
