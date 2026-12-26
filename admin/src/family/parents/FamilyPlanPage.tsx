import { useTranslation } from 'react-i18next'

import { BillingFundingRequest } from '../../components/features/billing/BillingFundingRequest'
import { UoaOrganisationBillingOverview } from '../../components/features/billing/UoaOrganisationBillingOverview'
import { QueryState } from '../../components/shared/QueryState'
import { useUoaBillingCapability } from '../../facades/billing/hooks'
import { FamilyCard, FamilyPage } from '../shell'
import './family-parents.css'

/**
 * Parents › Plan (`mockups/j-plans.html`): the family's plan, its use and its
 * top-ups. It is the organisation's billing as UnlikeOtherAI authors it, drawn
 * by the work Credits and billing page's own overview
 * (`UoaOrganisationBillingOverview`, docs/standards/customer-billing.md):
 * Nessie keeps no commercial state and writes no price here. UOA decides who
 * may manage it (`canManageBilling`); a parent it does not admit is told who can.
 */
export const FamilyPlanPage = () => {
  const { t } = useTranslation('family-parents')
  const capability = useUoaBillingCapability()
  return (
    <FamilyPage subtitle={t('plan.subtitle')} title={t('plan.title')}>
      <QueryState errorLabel={t('plan.unavailable')} loadingLabel={t('loading')} loadingVariant="detail" query={capability}>
        {() => capability.data?.canManageBilling ? (
          <div className="fpar-plan" data-testid="fpar-plan">
            <UoaOrganisationBillingOverview oneTeam />
            <p className="fpar-note">{t('plan.parentsOnly')}</p>
          </div>
        ) : (
          <FamilyCard>
            <p data-testid="fpar-plan-manager-only">{t('plan.managerOnly')}</p>
            <BillingFundingRequest primary />
          </FamilyCard>
        )}
      </QueryState>
    </FamilyPage>
  )
}
