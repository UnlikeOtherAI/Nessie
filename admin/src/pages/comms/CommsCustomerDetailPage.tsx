import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { CustomerFields } from '../../components/features/comms/CustomerFields'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCustomer, type CustomerKey } from '../../facades/comms-crm/hooks'

/**
 * A CRM record no contact is linked to, opened from a lifecycle stage's list
 * (contact-identities/surfaces.md §2): the record as the CRM holds it, and
 * that it is only a record — nobody has written to a connected channel as it.
 * A record a contact is linked to is shown on that contact's page instead.
 */
export const CommsCustomerDetailPage = () => {
  const { t } = useTranslation('commsCrm')
  const { provider, teamId, recordId } = useParams()
  const key: CustomerKey | null = provider === 'deepcrm' || provider === 'hubspot'
    ? teamId && recordId ? { provider, teamId, recordId, orgId: '' } : null : null
  const customer = useCustomer(key)
  const currentCustomer = customer.isSuccess ? customer.data : null

  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={currentCustomer?.displayName ?? t('detail.title')} />
    <PageBody>
      <div className="w-full">
        <QueryState query={customer} loadingLabel={t('loading')} errorLabel={t('detail.unavailable')}>
          {() => currentCustomer ? <><div className="admin-card grid gap-3 p-5 text-sm text-[var(--tx2)]">
            <p className="text-[var(--tx3)]">{t('detail.recordOnly')}</p>
            <p>{currentCustomer.companyLabel ?? t('detail.noCompany')}</p>
            {currentCustomer.lifecycle ? <p>{t('detail.lifecycle')}: {currentCustomer.lifecycle}</p> : null}
            {currentCustomer.ownerLabel ? <p>{t('detail.owner')}: {currentCustomer.ownerLabel}</p> : null}
            <p>{t('detail.provider')}: {t(currentCustomer.key.provider === 'deepcrm'
              ? 'settings.deepCrm' : 'settings.hubSpot')}</p>
          </div>
            <CustomerFields recordKey={currentCustomer.key} />
          </> : null}
        </QueryState>
      </div>
    </PageBody>
  </div>
}

export default CommsCustomerDetailPage
