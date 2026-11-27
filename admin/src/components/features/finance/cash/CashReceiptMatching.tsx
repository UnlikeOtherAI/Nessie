import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_RECEIPT_MATCH_PAGE_SIZE, type FinanceCashReceiptDetail,
  type FinanceCashReceiptMatchPage } from '@nessie/schemas/finance-cash'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { cashReceiptCandidateLabel, cashReceiptMatchCommand, cashReceiptMatchModel, useCashReceiptMatches } from '../../../../facades/finance-cash/receipts'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'
import { useBankMutation } from '../bank/useBankMutation'

type ReviewProps = { canUse: () => boolean; onSaved: () => void }
type Candidate = FinanceCashReceiptMatchPage['candidates'][number]

export function CashReceiptMatching({ source, id, canUse, onSaved, onCancel }: ReviewProps & {
  source: FinanceCashReceiptMatchPage['source']; id: string; onCancel: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [page, setPage] = useState(1)
  const [selection, setSelection] = useState<Candidate>()
  const query = useCashReceiptMatches(source, id, page)
  const active = () => canUse() && query.canUse()
  const mutation = useBankMutation(active)
  const heading = t(source === 'receipt' ? 'cash.receiptMatch.findExpense' : 'cash.receiptMatch.findReceipt')
  const label = (candidate: Candidate) => cashReceiptCandidateLabel(candidate, source, i18n.language)
  const confirm = t('cash.receiptMatch.attach')
  const noLongerEligible = Boolean(selection && !query.data?.candidates.some(candidate =>
    candidate.id === selection.id && candidate.receiptRevision === selection.receiptRevision))
  useLocalBack({ id: 'cash-receipt-match-' + id, active: true, label: heading,
    priority: LOCAL_BACK_PRIORITY.columnBase, onBack: onCancel })
  return <Section title={heading} description={t('cash.receiptMatch.eligibility')}>
    {!query.data ? query.isError ? <div>
      <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button>
    </div> : <p role="status">{t('cash.loading')}</p> : null}
    {query.data ? <FinanceDataTable model={cashReceiptMatchModel(query.data, i18n.language, t)}
      onOpen={id => {
        const candidate = query.data?.candidates.find(choice => choice.id === id)
        if (candidate && active()) { mutation.clear(); setSelection(candidate) }
      }} /> : null}
    {query.data && (page > 1 || query.data.hasNext) ? <PaginationFooter
      page={page - 1} pageSize={FINANCE_RECEIPT_MATCH_PAGE_SIZE}
      pageCount={page + Number(query.data.hasNext)} showPageSize={false} label={heading} canPrevious={page > 1}
      canNext={query.data.hasNext} onPageSizeChange={() => undefined}
      onPageChange={value => setPage(value + 1)} /> : null}
    <button type="button" className="admin-button admin-button-secondary self-start" onClick={onCancel}>{common('cancel')}</button>
    <ConfirmDialog open={Boolean(selection)} title={confirm} confirmLabel={confirm} cancelLabel={common('cancel')}
      pending={mutation.busy} stackActionsOnPhone confirmDisabled={noLongerEligible}
      onCancel={() => setSelection(undefined)}
      body={<div data-nessie-private>
        {selection ? <p>{label(selection)}</p> : null}
        <p>{t('cash.receiptMatch.effect')}</p>
        {noLongerEligible || mutation.error ? <div className="mt-3 grid justify-items-start gap-2">
          <p role="alert">{t('cash.' + (noLongerEligible ? 'conflict' : cashErrorKey(mutation.error)))}</p>
          <button type="button" className="admin-button admin-button-secondary" disabled={mutation.busy}
            onClick={() => { setSelection(undefined); mutation.clear(); query.refetch() }}>{t('cash.retry')}</button>
        </div> : null}
      </div>}
      onConfirm={() => {
        if (!selection || noLongerEligible) return
        void mutation.run(cashReceiptMatchCommand(source, id, selection), onSaved)
      }} />
  </Section>
}

export function CashReceiptDetach({ receipt, entryId, canUse, onSaved }: ReviewProps & {
  receipt: FinanceCashReceiptDetail; entryId: string
}) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const mutation = useBankMutation(canUse)
  const action = t('cash.receiptMatch.detach')
  return <div className="mt-3">
    <button type="button" className="admin-button admin-button-secondary min-h-11"
      onClick={() => { if (canUse()) { setReason(''); mutation.clear(); setOpen(true) } }}>{action}</button>
    <ConfirmDialog open={open} title={action} confirmLabel={action} cancelLabel={common('cancel')}
      confirmDisabled={!reason.trim()} stackActionsOnPhone pending={mutation.busy} onCancel={() => setOpen(false)}
      body={<div data-nessie-private className="grid gap-3">
        <p>{t('cash.receiptMatch.detachEffect')}</p>
        <FormField label={t('cash.reason')} required>
          <Textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
        </FormField>
        {mutation.error ? <p role="alert">{t('cash.' + cashErrorKey(mutation.error))}</p> : null}
      </div>}
      onConfirm={() => {
        if (!reason.trim()) return
        void mutation.run({ action: 'detachReceipt', receiptId: receipt.id, entryId, expectedRevision: receipt.revision,
          reason: reason.trim() }, onSaved)
      }} />
  </div>
}
