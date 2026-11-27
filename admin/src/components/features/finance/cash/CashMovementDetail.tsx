import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashMovementModel, cashPagePath, cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CashTransactionClassification } from './CashTransactionClassification'
import { CashFacts } from './CashFacts'
import { CashReceiptMatching } from './CashReceiptMatching'
import { CashForm } from './CashForm'
import { CashEffectProposals } from './CashEffectProposals'

export function CashMovementDetail({ id }: { id: string }) {
  const { t, i18n } = useTranslation('finance')
  const query = useCashPage('transactions', 1, '', { entryId: id })
  const open = useOpenRoute()
  const [reverse, setReverse] = useState(false)
  const [reviewReceipt, setReviewReceipt] = useState(false)
  const entry = query.data?.selectedEntry
  const write = Boolean(query.data?.write)
  const model = entry && cashMovementModel(entry, write, i18n.language, t)
  const canLink = Boolean(query.data?.reconcile && entry?.kind === 'entry' && !entry.receiptId && !entry.payableBill
    && entry.amount?.startsWith('-') && !entry.locked)
  const canReverse = () => query.canUse() && write && Boolean(entry?.canReverse)
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={model?.title ?? t('cash.movement')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open(cashPagePath('transactions')) }}
      actions={reverse || reviewReceipt ? [] : model?.actions.map(action => ({ ...action, priority: 10,
        onSelect: () => { if (canReverse()) setReverse(true) } }))} />
    <PageBody>
      {query.isError ? <div><p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
        <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button></div>
        : !entry || !model ? <p role="status">{t('cash.loading')}</p> : reverse ?
          <CashForm action="reverseEntry" selection={entry} preferredCurrency={null} onCancel={() => setReverse(false)}
            canUse={canReverse} onSaved={resultId => { setReverse(false); void open(cashRecordPath('transactions', resultId)) }} />
          : reviewReceipt && canLink ? <CashReceiptMatching source="entry" id={id} canUse={query.canUse}
            onCancel={() => setReviewReceipt(false)} onSaved={() => { setReviewReceipt(false); query.refetch() }} />
          : <>
            <CashEffectProposals target="transaction" entryId={entry.id} canUse={query.canUse}
              canApprove={canReverse()} onCompleted={query.refetch} />
            <CashFacts model={model.facts} />
            <CashTransactionClassification entryId={id} />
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
          </>}
    </PageBody>
  </div>
}
