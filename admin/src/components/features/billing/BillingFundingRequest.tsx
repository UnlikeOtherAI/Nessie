import { useTranslation } from 'react-i18next'
import type { BillingCreditsV1 } from '@unlikeotherai/billing-statement-protocol'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useUoaBillingFundingRequest } from '../../../facades/billing/hooks'

/** One UOA-authorized funding request, shared by billing and in-context recovery. */
export const BillingFundingRequest = ({ request, primary = false }: {
  request: NonNullable<BillingCreditsV1['funding_request']>
  primary?: boolean
}) => {
  const { t } = useTranslation('billing')
  const funding = useUoaBillingFundingRequest()
  return (
    <div className="grid justify-items-start gap-2" data-testid="billing-funding-request">
      {request.disabled_reason && <p className="text-sm text-[color:var(--tx2)]">{request.disabled_reason}</p>}
      <button className={`admin-button ${primary ? 'admin-button-primary' : 'admin-button-secondary'}
        max-w-full whitespace-normal text-left`}
        disabled={!request.enabled || funding.isPending} onClick={() => funding.mutate()} type="button">
        {funding.isPending ? t('credits.fundingRequestSending') : request.label}
      </button>
      {funding.data && (
        <p role="status" className="text-sm">
          {t(funding.data.delivered ? 'credits.fundingRequestDelivered' : 'credits.fundingRequestNotDelivered')}
        </p>
      )}
      {funding.isError && (
        <p role="alert" className="text-sm text-[color:var(--danger-text)]">
          {billingActionErrorMessage(funding.error) ?? t('credits.fundingRequestFailed')}
        </p>
      )}
    </div>
  )
}
