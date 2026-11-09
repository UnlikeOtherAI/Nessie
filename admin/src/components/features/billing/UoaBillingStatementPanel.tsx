import { useTranslation } from 'react-i18next'
import { useUoaBillingStatement } from '../../../facades/billing/hooks'
import { QueryState } from '../../shared/QueryState'
import { UoaBillingStatementDetails } from './UoaBillingStatementDetails'
import { UoaBillingSubscriptionControls } from './UoaBillingSubscriptionControls'

/** Legacy statement consumers share the overview's subscription controls. */
export const UoaBillingPlanSummary = () => {
  const { t } = useTranslation('billing')
  const statement = useUoaBillingStatement()
  return <QueryState query={statement} errorLabel={t('statement.unavailable')}
    loadingLabel={t('statement.loading')}>
    {() => statement.data && <UoaBillingSubscriptionControls subscription={statement.data} summary />}
  </QueryState>
}

export const UoaBillingStatementPanel = () => {
  const { t } = useTranslation('billing')
  const statement = useUoaBillingStatement()
  return <section data-testid="uoa-billing-statement">
    <QueryState query={statement} errorLabel={t('statement.unavailable')} loadingLabel={t('statement.loading')}>
      {() => statement.data && <div className="grid min-w-0 gap-8">
        <section>
          <h2 className="admin-section-heading">{t('statement.totalDue')}</h2>
          {statement.data.totals.length === 0 ? <p>{t('statement.totalUnavailable')}</p>
            : statement.data.totals.map((total) => <p className="mt-2 text-2xl font-semibold" key={total.currency}>
              {total.total_due.display}
            </p>)}
        </section>
        <UoaBillingStatementDetails statement={statement.data} />
        <UoaBillingSubscriptionControls subscription={statement.data} />
      </div>}
    </QueryState>
  </section>
}
