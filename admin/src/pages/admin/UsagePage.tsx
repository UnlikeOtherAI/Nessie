import { Skeleton } from '../../components/primitives/Skeleton'
import { useTranslation } from 'react-i18next'

import { CreditBudgetsSection } from '../../components/features/usage/CreditBudgetsSection'
import { LocalUsageSection } from '../../components/features/usage/LocalUsageSection'
import { StorageQuotasSection } from '../../components/features/usage/StorageQuotasSection'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useUoaBillingCapability } from '../../facades/billing/hooks'

/** Customer limits are UOA-rated credits; local metering remains private ops data. */
export const UsagePage = () => {
  const { t } = useTranslation('operations')
  const { t: billingText } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const isSuperAdmin = useIsSuperAdmin()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const scopeKey = capability.data?.scope ? JSON.stringify(capability.data.scope) : 'pending'

  return <section className="flex h-full min-h-0 flex-col">
    <ScreenHeader eyebrow={t('rootPages.organisation')} title={t('rootPages.usageTitle')} />
      <PageBody>
        {capability.isLoading ? <Skeleton label={billingText('cycles.loading')} variant="detail" /> : null}
        {!capability.isLoading && capability.data?.scope?.userId
          ? <CreditBudgetsSection canManageBilling={capability.data.canManageBilling}
              key={scopeKey} scopeKey={scopeKey} />
          : null}
        {isOrganizationAdmin ? <StorageQuotasSection key={`storage-${scopeKey}`} scopeKey={scopeKey} /> : null}
        {!capability.isLoading && !capability.data?.scope?.userId
          ? <p role="alert">{billingText('cycles.managerOnly')}</p> : null}
        {isSuperAdmin ? <LocalUsageSection enabled /> : null}
      </PageBody>
  </section>
}
