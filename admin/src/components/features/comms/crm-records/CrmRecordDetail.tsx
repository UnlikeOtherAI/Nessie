import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import type { CrmRecordKind } from '@nessie/schemas'
import { useCustomer, useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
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
  const rows = authorities.data?.authorities ?? []
  const direct = rows.find((row) => row.provider === provider && row.teamId === teamId)
  const legacy = kind === 'contacts'
    ? rows.filter((row) => row.provider === provider && row.externalTeamId === teamId) : []
  const authority = direct ?? (legacy.length === 1 ? legacy[0] : undefined)
  const scope = authority ? { kind, provider: authority.provider, teamId: authority.teamId } : null
  const query = useCrmRecordDetail(scope, recordId ?? '')
  const detail = query.isSuccess ? query.data : null
  // Reading the base contact does not require schema administration/read permission.
  const base = useCustomer(kind === 'contacts' && scope && query.isError ? {
    provider: scope.provider, teamId: scope.teamId, recordId: recordId ?? '',
  } : null)
  const summary = query.isError && base.isSuccess ? base.data : null
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader actions={scope ? [{ id: 'record-fields', kind: 'link', href: crmFieldsPath(kind, scope.teamId),
      label: t('fields.title'), priority: 60 }] : undefined}
      title={detail?.record.displayName ?? summary?.displayName
        ?? t(kind === 'businesses' ? 'businesses.detail' : 'detail.title')} />
    <PageBody><QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
      {() => scope ? <div className="grid gap-4">
      {summary ? <div className="text-sm text-[color:var(--tx3)]">
        {summary.emails.map((email) => <p key={email}>{email}</p>)}
        {summary.phones.map((phone) => <p key={phone}>{phone}</p>)}
        {summary.companyLabel ? <p>{summary.companyLabel}</p> : null}
      </div> : null}
      <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={query}>
        {() => detail ? <CrmRecordForm key={`${kind}:${scope.provider}:${scope.teamId}:${detail.record.id}`}
          record={detail.record} schema={detail.schema} /> : null}
      </QueryState></div> : <EmptyState>{t('detail.unavailable')}</EmptyState>}
    </QueryState></PageBody>
  </div>
}
