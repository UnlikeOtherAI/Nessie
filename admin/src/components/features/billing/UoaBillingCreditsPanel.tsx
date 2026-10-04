import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import type {
  BillingCreditsManagerV1,
  BillingCreditsMemberV1,
  BillingCreditsV1,
} from '@unlikeotherai/billing-statement-protocol'

import { useUoaBillingCredits, useUoaBillingFundingRequest } from '../../../facades/billing/hooks'
import { Pill } from '../../primitives/Pill'
import { Notice } from '../../primitives/Notice'
import { QueryState } from '../../shared/QueryState'
import { Row } from '../../shared/RowList'
import { UoaBillingAutoTopUpDialog } from './UoaBillingAutoTopUpDialog'
import { UoaBillingBuyCreditsDialog } from './UoaBillingBuyCreditsDialog'

const isManagerCredits = (
  credits: BillingCreditsV1,
): credits is BillingCreditsManagerV1 =>
  credits.viewer.role === 'billing_manager'

// A flat divider-only list — deliberately not `RowList`, which draws its own
// bordered box outside a Card. The prototype has no boxes here, only thin
// row dividers.
const FlatList = ({ children }: { children: React.ReactNode }) => (
  <ul className="divide-y divide-[color:var(--sep)]">{children}</ul>
)

const ManagerServiceBreakdown = ({
  credits,
}: {
  credits: BillingCreditsManagerV1
}) => {
  const { t } = useTranslation('billing')
  return (
  <div>
    <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('credits.usedByService')}</h2>
    {credits.credit_summary.consumed_breakdown.length === 0 ? (
      <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('credits.noneUsed')}</p>
    ) : (
      <FlatList>
        {credits.credit_summary.consumed_breakdown.map((item) => (
          <Row
            key={item.service.id}
            subtitle={t('credits.managerAttribution', {
              users: item.users.length, unattributed: item.unattributed_credits_consumed.display,
            })}
            title={item.service.name}
            trailing={<span className="text-[color:var(--tx)]">{item.credits_consumed.display}</span>}
          >
            {item.users.length > 0 && (
              <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
                {item.users.map((user) => (
                  <div className="flex justify-between gap-3" key={user.user_id}>
                    <span>{user.display_name}</span>
                    <span>{user.credits_consumed.display}</span>
                  </div>
                ))}
              </div>
            )}
          </Row>
        ))}
      </FlatList>
    )}
  </div>
  )
}

const MemberServiceBreakdown = ({
  credits,
}: {
  credits: BillingCreditsMemberV1
}) => {
  const { t } = useTranslation('billing')
  return (
  <div>
    <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('credits.usedByService')}</h2>
    {credits.credit_summary.consumed_breakdown.length === 0 ? (
      <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('credits.noneUsed')}</p>
    ) : (
      <FlatList>
        {credits.credit_summary.consumed_breakdown.map((item) => (
          <Row
            key={item.service.id}
            subtitle={t('credits.memberAttribution', {
              yours: item.viewer_credits_consumed.display,
              others: item.other_team_members_credits_consumed.display,
              unattributed: item.unattributed_credits_consumed.display,
            })}
            title={item.service.name}
            trailing={<span className="text-[color:var(--tx)]">{item.credits_consumed.display}</span>}
          />
        ))}
      </FlatList>
    )}
  </div>
  )
}

const ServiceBreakdown = ({ credits }: { credits: BillingCreditsV1 }) =>
  isManagerCredits(credits)
    ? <ManagerServiceBreakdown credits={credits} />
    : <MemberServiceBreakdown credits={credits} />

const RecentActivity = ({ credits }: { credits: BillingCreditsV1 }) => {
  const { t, i18n } = useTranslation('billing')
  return (
  <div>
    <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('credits.recentActivity')}</h2>
    {credits.recent_entries.length === 0 ? (
      <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('credits.noRecentActivity')}</p>
    ) : (
      <FlatList>
        {credits.recent_entries.map((entry) => (
          <Row
            key={entry.id}
            subtitle={`${entry.detail} · ${new Date(entry.occurred_at).toLocaleString(i18n.resolvedLanguage ?? 'en-GB')}`}
            title={entry.label}
            trailing={
              <div className="text-right text-sm">
                <div className="text-[color:var(--tx)]">
                  {entry.direction === 'credit' ? '+' : '−'}{entry.credits.display}
                </div>
                <div className="mt-0.5 text-xs text-[color:var(--tx2)]">
                  {t('credits.remaining', { amount: entry.credit_balance_after.display })}
                </div>
              </div>
            }
          />
        ))}
      </FlatList>
    )}
  </div>
  )
}

const AutoTopUpRow = ({
  credits,
  onOpen,
}: {
  credits: BillingCreditsV1
  onOpen: () => void
}) => {
  const { t } = useTranslation('billing')
  if (!isManagerCredits(credits)) {
    return (
      <div className="mt-5 border-y border-[color:var(--sep)] py-4">
        <div className="font-medium text-[color:var(--tx)]">{t('credits.autoTopUp')}</div>
        <div className="mt-0.5 text-sm text-[color:var(--tx2)]">
          {t(`paymentMethod.${credits.automatic_top_up.payment_method.status}`)}
        </div>
        <p className="mt-1 text-xs text-[color:var(--tx2)]">
          {t('credits.autoTopUpManagerOnly')}
        </p>
      </div>
    )
  }

  const automatic = credits.automatic_top_up
  return (
    <button
      className="mt-5 flex w-full items-center justify-between gap-4 border-y border-[color:var(--sep)] py-4 text-left"
      onClick={onOpen}
      type="button"
    >
      <div className="min-w-0">
        <div className="font-medium text-[color:var(--tx)]">{automatic.display_status}</div>
        <div className="mt-0.5 text-sm text-[color:var(--tx2)]">{automatic.description}</div>
      </div>
      <span className="flex-none text-[color:var(--tx3)]">›</span>
    </button>
  )
}

const BalanceActions = ({
  credits,
  onBuyCredits,
  onViewStatement,
}: {
  credits: BillingCreditsV1
  onBuyCredits: () => void
  onViewStatement?: () => void
}) => {
  const { t } = useTranslation('billing')
  return (
  <div className="flex flex-none gap-2.5">
    {onViewStatement && (
      <button
        className="admin-button admin-button-secondary"
        onClick={onViewStatement}
        type="button"
      >
        {t('credits.viewStatement')}
      </button>
    )}
    {isManagerCredits(credits) && credits.capabilities.can_top_up && (
      <button
        className="admin-button admin-button-primary"
        onClick={onBuyCredits}
        type="button"
      >
        {t('credits.buyCredits')}
      </button>
    )}
  </div>
  )
}

export const UoaBillingCreditsPanel = ({
  onViewStatement,
}: {
  /** Omitted when the viewer's capability grant has no readable statement. */
  onViewStatement?: () => void
} = {}) => {
  const { t } = useTranslation('billing')
  const credits = useUoaBillingCredits()
  const data = credits.data
  const [buyCreditsOpen, setBuyCreditsOpen] = useState(false)
  const [autoTopUpOpen, setAutoTopUpOpen] = useState(false)
  const fundingRequest = useUoaBillingFundingRequest()

  return (
    <section className="min-w-0" data-testid="uoa-billing-credits">
      <QueryState
        errorLabel={t('credits.unavailable')}
        loadingLabel={t('credits.loading')}
        query={credits}
      >
        {() => data && (
          <div className="grid min-w-0 grid-cols-1 gap-8">
            <div>
              <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
                <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('credits.balance')}</h2>
                <Pill size="sm" tone="outline">
                  {data.viewer.role === 'billing_manager'
                    ? t('credits.fullTeamDetail')
                    : t('credits.yourUsageTeamTotals')}
                </Pill>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div
                    className="text-[28px] font-semibold tracking-tight text-[color:var(--tx)]"
                    data-testid="remaining-credits"
                  >
                    {data.credit_balance.display}
                  </div>
                  <div className="mt-1 text-sm font-medium text-[color:var(--tx)]">
                    {data.credit_balance.label}
                  </div>
                  <p className="mt-1 max-w-2xl text-[color:var(--tx2)]">
                    {data.credit_balance.description}
                  </p>
                  {data.billing_status && (
                    <p className="mt-2 max-w-2xl text-sm text-[color:var(--tx2)]" data-testid="billing-reconciliation-status">
                      {data.billing_status.message}
                    </p>
                  )}
                  <p className="mt-2 text-sm text-[color:var(--tx3)]">
                    {t('credits.summary', {
                      added: data.credit_summary.credits_added.display,
                      used: data.credit_summary.credits_consumed.display,
                      pending: data.credit_summary.pending_credits.display,
                    })}
                  </p>
                </div>
                <BalanceActions
                  credits={data}
                  onBuyCredits={() => setBuyCreditsOpen(true)}
                  onViewStatement={onViewStatement}
                />
              </div>
              {data.controlled_by && (
                <p className="mt-3 text-sm text-[color:var(--tx2)]">{data.controlled_by.message}</p>
              )}
              {data.attention && data.attention.length > 0 && (
                <Notice className="mt-4" data-testid="billing-credit-attention" role="status" tone="warning">
                  <ul className="list-disc space-y-1 pl-5">
                    {data.attention.map((item) => (
                      <li key={item.event_key}>{t(`credits.attention.${item.kind}`)}</li>
                    ))}
                  </ul>
                </Notice>
              )}
              {data.funding_request && (
                <div className="mt-4 grid justify-items-start gap-2" data-testid="billing-funding-request">
                  {data.funding_request.disabled_reason && (
                    <p className="text-sm text-[color:var(--tx2)]">{data.funding_request.disabled_reason}</p>
                  )}
                  <button
                    className="admin-button admin-button-secondary"
                    disabled={!data.funding_request.enabled || fundingRequest.isPending}
                    onClick={() => fundingRequest.mutate()}
                    type="button"
                  >
                    {fundingRequest.isPending ? t('credits.fundingRequestSending') : data.funding_request.label}
                  </button>
                  {fundingRequest.data && (
                    <Notice role="status" tone={fundingRequest.data.delivered ? 'success' : 'neutral'}>
                      {t(fundingRequest.data.delivered
                        ? 'credits.fundingRequestDelivered' : 'credits.fundingRequestNotDelivered')}
                    </Notice>
                  )}
                  {fundingRequest.isError && (
                    <Notice role="alert" tone="danger">
                      {billingActionErrorMessage(fundingRequest.error) ?? t('credits.fundingRequestFailed')}
                    </Notice>
                  )}
                </div>
              )}
              <AutoTopUpRow credits={data} onOpen={() => setAutoTopUpOpen(true)} />
              <p className="mt-3 text-xs text-[color:var(--tx3)]">
                {data.conversion.description}
              </p>
            </div>

            <ServiceBreakdown credits={data} />
            <RecentActivity credits={data} />

            {isManagerCredits(data) && (
              <>
                <UoaBillingBuyCreditsDialog
                  credits={data}
                  onClose={() => setBuyCreditsOpen(false)}
                  open={buyCreditsOpen}
                />
                <UoaBillingAutoTopUpDialog
                  credits={data}
                  onClose={() => setAutoTopUpOpen(false)}
                  open={autoTopUpOpen}
                />
              </>
            )}
          </div>
        )}
      </QueryState>
    </section>
  )
}
