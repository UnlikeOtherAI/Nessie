import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeIssueAction, FinanceNativeCreditAction } from '../../src/components/features/finance/native-actions'
import { useFinancePageAdmission } from '../../src/facades/finance-page-read'
import { emptyNativeActionBuffer, buildNativeActionCommand } from '../../src/facades/finance-native-actions/model'
import { nativeActionStorageKey, nativeActionJournalKey } from '../../src/facades/finance-native-actions/useNativeAction'
import { makeNativeActionsData, makeNativeActionReview, nativeFixtureReceipt, nativeActionId } from './data'
import type { FinanceNativeActionGateway } from '../../src/facades/finance-native-actions/contracts'

const FixtureContent = () => {
  const { t } = useTranslation('financeNativeActions')
  const admission = useFinancePageAdmission()
  const [recorded, setRecorded] = useState(false)
  const fixture = useMemo(() => {
    if (!admission.organizationId || !admission.teamId) return null
    const query = new URLSearchParams(window.location.search)
    const country = query.get('country') === 'CZ' ? 'CZ' : 'GB'
    const scenario = query.get('nativeCase') ?? 'blank'
    const data = makeNativeActionsData(country, { organizationId: admission.organizationId, teamId: admission.teamId })
    const receipts = new Map<string, FinanceNativeReceipt>()
    const context = (kind: 'invoice' | 'credit') => kind === 'invoice' ? data.invoice : data.credit
    if (scenario !== 'blank') {
      for (const kind of ['invoice', 'credit'] as const) {
        const targetId = nativeActionId(kind === 'invoice' ? 8 : 14)
        const key = nativeActionStorageKey(kind, data.invoice.ledgerId, targetId)
        const buffer = { ...emptyNativeActionBuffer(kind, data.invoice.ledgerId, targetId),
          fields: kind === 'invoice' ? data.fields : { seriesId: nativeActionId(13),
            correctionCase: 'agreed_price_reduction', reason: 'Agreed reduction / Dohodnutá sleva',
            issueDate: '2026-11-09', eventDate: '2026-11-09', vatStatusUnchanged: 'yes',
            accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-11-30', legalHold: 'no' },
          lines: kind === 'credit' ? [{ lineId: 'consulting', selected: true, netAmount: '100.00', quantity: '1' }] : [] }
        if (scenario === 'recover') {
          const input = buildNativeActionCommand(context(kind), buffer, nativeActionId(kind === 'invoice' ? 20 : 21))
          const reviewed = makeNativeActionReview(context(kind), input)
          buffer.attempt = { reviewed, receipt: null }
          receipts.set(input.command.key, nativeFixtureReceipt(reviewed))
          const journal = nativeActionJournalKey(kind, data.invoice.ledgerId, targetId)
          if (journal) window.localStorage.setItem(journal,
            JSON.stringify({ version: 1, active: buffer.attempt, history: [] }))
        }
        if (key && window.localStorage.getItem(key) === null) window.localStorage.setItem(key, JSON.stringify(buffer))
      }
    }
    const gateway: FinanceNativeActionGateway = {
      load: async kind => {
        if (scenario === 'denied') throw new Error('Synthetic source refusal')
        return structuredClone(context(kind))
      },
      review: async input => {
        if (scenario === 'refused') throw new Error('Synthetic source refusal')
        const review = makeNativeActionReview(context(input.kind), input)
        if (scenario === 'mismatch') {
          review.command = { ...review.command, key: nativeActionId(99) }
          if (review.kind === 'invoice') review.preparation.command = review.command
        }
        return review
      },
      recover: async query => ({ receipt: receipts.get(query.key) ?? null, customerAvailability: 'not_asserted' }),
      issueInvoice: async () => { throw new Error('Source readiness must never dispatch an effect') },
      issueCredit: async () => { throw new Error('Source readiness must never dispatch an effect') },
    }
    return { data, gateway }
  }, [admission.organizationId, admission.teamId])
  return <div className="grid gap-6 p-4" data-native-actions-fixture>
    <p role="note">{t('fixtureNotice')}</p>
    {fixture ? <>
      <FinanceNativeIssueAction ledgerId={fixture.data.invoice.ledgerId} draftId={nativeActionId(8)}
        gateway={fixture.gateway} onRecorded={() => setRecorded(true)} />
      <FinanceNativeCreditAction ledgerId={fixture.data.credit.ledgerId} invoiceId={nativeActionId(14)}
        gateway={fixture.gateway} onRecorded={() => setRecorded(true)} />
    </> : null}
    {recorded ? <p>{t('recordedAvailabilityUnknown')}</p> : null}
  </div>
}
/** Root registers this entry only in the local dev fixture; ordinary bundles never import it. */
export const FinanceNativeActionsFixture = () => import.meta.env.DEV
  && import.meta.env.NESSIE_FINANCE_NATIVE_ACTIONS_E2E_FIXTURE === '1' ? <FixtureContent /> : null
