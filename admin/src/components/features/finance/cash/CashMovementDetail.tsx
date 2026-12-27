import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceCashRow } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { cashMovementModel, cashPagePath, cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceInventoryScreen } from '../FinanceInventoryScreen'
import { FinanceReadState } from '../FinanceReadState'
import { CashEffectProposals } from './CashEffectProposals'
import { CashFacts } from './CashFacts'
import { CashForm } from './CashForm'
import { CashReceiptMatching } from './CashReceiptMatching'
import { CashTransactionClassification } from './CashTransactionClassification'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function CashMovementDetail({ id }: { id: string }) {
  const { t, i18n } = useTranslation('finance')
  const query = useCashPage('transactions', 1, '', { entryId: id })
  const open = useOpenRoute()
  const [reverse, setReverse] = useState<FinanceCashRow>()
  const [reviewReceipt, setReviewReceipt] = useState(false)
  const entry = query.data?.selectedEntry
  const write = Boolean(query.data?.write)
  const model = entry && cashMovementModel(entry, write, i18n.language, t)
  const canLink = Boolean(query.data?.reconcile && entry?.kind === 'entry' && !entry.receiptId && !entry.payableBill
    && entry.amount?.startsWith('-') && !entry.locked)
  const canReverse = () => query.canUse() && write && Boolean(entry?.canReverse)
  const reviewing = reviewReceipt && canLink
  return <FinanceInventoryScreen
    header={<ScreenHeader title={model?.title ?? t('cash.movement')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open(cashPagePath('transactions')) }}
      actions={reverse || reviewReceipt ? [] : model?.actions.map(action => ({ ...action, priority: 10,
        onSelect: () => { if (canReverse()) setReverse(entry) } }))} />}
  >
    <FinanceBusinessLine />
    {query.isError ? <FinanceReadState error={query.error} retry={query.refetch} />
      : reverse ? <CashForm action="reverseEntry" selection={reverse} preferredCurrency={null}
        onCancel={() => setReverse(undefined)} canUse={canReverse}
        onSaved={resultId => { setReverse(undefined); void open(cashRecordPath('transactions', resultId)) }} />
        : reviewing ? <CashReceiptMatching source="entry" id={id} canUse={query.canUse}
          onCancel={() => setReviewReceipt(false)} onSaved={() => { setReviewReceipt(false); query.refetch() }} />
          : <>
            {entry?.id === id && <CashEffectProposals target="transaction" entryId={id} canUse={query.canUse}
              canApprove={canReverse()} onCompleted={query.refetch} />}
            {!entry || !model ? <FinanceReadState /> : <CashFacts model={model.facts} />}
            <CashTransactionClassification entryId={id} />
            {entry && model ? <>
              {write && !entry.canReverse && !entry.receiptId && !entry.reversedById && !entry.reversesId ?
                <p>{t('cash.matchedEntry')}</p> : null}
              {query.data?.reconcile && entry.locked ? <p>{t('cash.closedPeriod')}</p> : null}
              <div className="flex flex-wrap gap-2">
                {canLink ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
                  onClick={() => { if (query.canUse()) setReviewReceipt(true) }}>{t('cash.receiptMatch.findReceipt')}</button> : null}
                {model.links.map(link => <button key={link.id} type="button"
                  className="admin-button admin-button-secondary admin-button-wrap min-h-11"
                  onClick={() => { if (query.canUse()) void open(link.id) }}>{link.label}</button>)}
              </div>
            </> : null}
          </>}
  </FinanceInventoryScreen>
}
