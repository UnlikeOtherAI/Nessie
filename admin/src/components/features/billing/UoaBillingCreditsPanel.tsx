import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import type {
  BillingCreditsManagerV1,
  BillingCreditsMemberV1,
  BillingCreditsV1,
} from '@unlikeotherai/billing-statement-protocol'

import { useUoaBillingCredits, useUoaBillingFundingRequest } from '../../../facades/billing/hooks'
import { regionCurrencyValue } from '../../../facades/billing/credit-offers'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { Notice } from '../../primitives/Notice'
import { QueryState } from '../../shared/QueryState'
import { EmptyState } from '../../shared/EmptyState'
import { Section } from '../../shared/PageBody'
import { Row, RowList } from '../../shared/RowList'
import { UoaBillingAutoTopUpDialog } from './UoaBillingAutoTopUpDialog'
import { UoaBillingBuyCreditsDialog } from './UoaBillingBuyCreditsDialog'

const isManagerCredits = (
  credits: BillingCreditsV1,
): credits is BillingCreditsManagerV1 =>
  credits.viewer.role === 'billing_manager'

const ManagerServiceBreakdown = ({
  credits,
}: {
  credits: BillingCreditsManagerV1
}) => {
  const { t } = useTranslation('billing')
  return (
  <Section title={t('credits.usedByService')}>
    {credits.credit_summary.consumed_breakdown.length === 0 ? (
      <EmptyState>{t('credits.noneUsed')}</EmptyState>
    ) : (
      <RowList>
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
      </RowList>
    )}
  </Section>
  )
}

const MemberServiceBreakdown = ({
  credits,
}: {
  credits: BillingCreditsMemberV1
}) => {
  const { t } = useTranslation('billing')
  return (
  <Section title={t('credits.usedByService')}>
    {credits.credit_summary.consumed_breakdown.length === 0 ? (
      <EmptyState>{t('credits.noneUsed')}</EmptyState>
    ) : (
      <RowList>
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
      </RowList>
    )}
  </Section>
  )
}

const ServiceBreakdown = ({ credits }: { credits: BillingCreditsV1 }) =>
  isManagerCredits(credits)
    ? <ManagerServiceBreakdown credits={credits} />
    : <MemberServiceBreakdown credits={credits} />

const RecentActivity = ({ credits }: { credits: BillingCreditsV1 }) => {
  const { t, i18n } = useTranslation('billing')
  return (
  <Section title={t('credits.recentActivity')}>
    {credits.recent_entries.length === 0 ? (
      <EmptyState>{t('credits.noRecentActivity')}</EmptyState>
    ) : (
      <RowList>
        {credits.recent_entries.map((entry) => (
          <Row
            key={entry.id}
            subtitle={`${entry.detail} · ${new Date(entry.occurred_at).toLocaleString(i18n.resolvedLanguage ?? 'en-GB')}`}
            title={entry.label}
            trailing={
              <div className="text-right text-sm">
                <div className="text-[color:var(--tx)]">
                  {entry.direction === 'credit' ? '+' : '−'}{entry.credits.display}
                  {/* What the entry is worth in the region currency, as UOA values it (credits protocol 2.3.0). */}
                  {regionCurrencyValue(entry.value) && <span className="text-[color:var(--tx2)]">
                    {' · '}{entry.direction === 'credit' ? '+' : '−'}{entry.value?.display}
                  </span>}
                </div>
                <div className="mt-0.5 text-xs text-[color:var(--tx2)]">
                  {t('credits.remaining', { amount: entry.credit_balance_after.display })}
                </div>
              </div>
            }
          />
        ))}
      </RowList>
    )}
  </Section>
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
      <div className="record-list-frame mt-6 px-5 py-3.5">
        <div className="text-sm font-medium text-[color:var(--tx)]">{t('credits.autoTopUp')}</div>
        <div className="mt-0.5 text-[13px] text-[color:var(--tx3)]">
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
    // The row that opens the top-up settings, framed and chevroned like every
    // other row that leads somewhere.
    <div className="record-list-frame mt-6">
      <button className="settings-row settings-row-compact-action settings-row-link w-full text-left"
        onClick={onOpen} type="button">
        <span className="settings-row-copy">
          <span className="settings-row-title block">{t('credits.autoTopUp')} · {automatic.display_status}</span>
          <span className="settings-row-description block">{automatic.description}</span>
        </span>
        <span aria-hidden="true" className="settings-row-control"><Icon name="chevronRight" size="sm" /></span>
      </button>
    </div>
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
  <div className="flex min-w-0 flex-wrap gap-2.5">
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
  afterBalance,
  onViewStatement,
}: {
  /** What the page shows between the balance and the usage: the plan and its add-ons. */
  afterBalance?: ReactNode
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
              <div className="mb-3 flex flex-wrap items-center gap-2.5">
                <SectionLabel as="h2" className="admin-section-heading" size="sm">{t('credits.balance')}</SectionLabel>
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
                  {/* What the balance is worth in the region currency, as UOA values it (credits protocol 2.3.0). */}
                  {regionCurrencyValue(data.credit_balance.value) && (
                    <p className="text-base font-medium text-[color:var(--tx)]" data-testid="remaining-credits-value">
                      {data.credit_balance.value?.label}
                    </p>
                  )}
                  <p className="mt-1 max-w-2xl text-sm text-[color:var(--tx2)]">
                    {data.credit_balance.label} · {data.credit_balance.description}
                  </p>
                  {data.billing_status && (
                    <p className="mt-2 max-w-2xl text-[13px] text-[color:var(--tx3)]" data-testid="billing-reconciliation-status">
                      {data.billing_status.message}
                    </p>
                  )}
                  <p className="mt-2 text-sm font-medium text-[color:var(--tx)]">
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
                {/* The rate the next credits used are valued at, in UOA's words (credits protocol 2.3.0), beside a
                    balance valued in the region's currency; a USD organisation's says nothing new. */}
                {regionCurrencyValue(data.credit_balance.value) && data.region_rate && (
                  <span data-testid="billing-region-rate"> · {data.region_rate.display}</span>
                )}
              </p>
            </div>

            {afterBalance}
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
