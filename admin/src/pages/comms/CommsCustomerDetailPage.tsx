import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCustomer, type CustomerKey } from '../../facades/comms-crm/hooks'

export const CommsCustomerDetailPage = () => {
  const { t } = useTranslation('commsCrm')
  const { provider, teamId, recordId } = useParams()
  const key: CustomerKey | null = provider === 'deepcrm' || provider === 'hubspot'
    ? teamId && recordId ? { provider, teamId, recordId, orgId: '' } : null : null
  const customer = useCustomer(key)

  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={customer.data?.displayName ?? t('detail.title')} />
    <PageBody>
      <div className="mx-auto max-w-3xl">
        <QueryState query={customer} loadingLabel={t('loading')} errorLabel={t('detail.unavailable')}>
          {() => customer.data ? <div className="admin-card grid gap-3 p-5 text-sm text-[var(--tx2)]">
            <p>{customer.data.companyLabel ?? t('detail.noCompany')}</p>
            {customer.data.lifecycle ? <p>{t('detail.lifecycle')}: {customer.data.lifecycle}</p> : null}
            {customer.data.ownerLabel ? <p>{t('detail.owner')}: {customer.data.ownerLabel}</p> : null}
            <p>{t('detail.provider')}: {t(customer.data.key.provider === 'deepcrm'
              ? 'settings.deepCrm' : 'settings.hubSpot')}</p>
          </div> : null}
        </QueryState>
      </div>
    </PageBody>
  </div>
}

export default CommsCustomerDetailPage
