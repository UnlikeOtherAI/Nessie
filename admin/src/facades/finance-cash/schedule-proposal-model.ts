import type { FinanceCashScheduleProposal } from '@nessie/schemas/finance-cash'
import type { FinanceFactGroup } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import type { CashText } from './presentation'

/** Exactly what approving records, for the desktop and phone schedule pages alike. */
export function cashScheduleProposalModel(proposal: FinanceCashScheduleProposal, locale: string, t: CashText,
  expires: string): FinanceFactGroup {
  const { review } = proposal
  const money = (value: { amount: string; currency: string }) =>
    formatNativeSummaryAmount(value.amount, locale) + ' ' + value.currency
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const instant = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return { id: proposal.id, title: review.description, facts: [
    { label: t('cash.description'), value: review.description },
    { label: t('cash.date'), value: day.format(new Date(review.dueDate + 'T00:00:00Z')) },
    { label: t('cash.account'), value: review.accountName },
    { label: t('cash.amount'), value: money(review.money) },
    ...(review.transfer ? [
      { label: t('cash.destination'), value: review.transfer.accountName },
      { label: t('cash.receivedAmount'), value: money(review.transfer.received) },
      ...(review.transfer.fee ? [{ label: t('cash.feeAmount'), value: money(review.transfer.fee) }] : []),
    ] : []),
    ...(proposal.status === 'pending' ? [{ label: expires, value: instant.format(new Date(proposal.expiresAt)) }] : []),
  ] }
}
