import { FinanceInput } from '../FinanceDateInput'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashPage, type FinanceCashStatementInput,
  type FinanceCashStatementReview } from '@nessie/schemas/finance-cash'
import { bankStatementInput, reviewBankStatement } from '../../../../facades/finance-cash/api'
import { bankAccountField, bankReviewModel } from '../../../../facades/finance-cash/bank-model'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashRecordPicker } from '../cash/CashRecordPicker'
import { BankFeedback } from './BankFeedback'
import { BankPager } from './BankPager'
import { useBankMutation } from './useBankMutation'

export function BankStatementImport({ accountId, binding, canUse, onOpen }: {
  accountId?: string; binding?: FinanceCashPage; canUse: () => boolean; onOpen: (id: string) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const [values, setValues] = useState({ accountId: accountId ?? '', endDate: '', closingAmount: '' })
  const [source, setSource] = useState<{ file: File } | { text: string }>()
  const [paste, setPaste] = useState(false)
  const [reviewed, setReviewed] = useState<{ source: FinanceCashStatementInput; result: FinanceCashStatementReview }>()
  const [error, setError] = useState<unknown>()
  const [page, setPage] = useState(1)
  const reviewing = useRef(false)
  const reviewHeading = useRef<HTMLSpanElement>(null)
  const [busy, setBusy] = useState(false)
  const mutation = useBankMutation(canUse)
  const reset = () => { setReviewed(undefined); setError(undefined); mutation.clear(); setPage(1) }
  const change = (key: keyof typeof values, value: string) => {
    reset()
    setValues(current => ({ ...current, [key]: value }))
  }
  const select = (next?: typeof source) => {
    reset()
    setSource(next)
  }
  const review = async (event: FormEvent) => {
    event.preventDefault()
    if (!binding || !source || reviewing.current || !canUse()) return
    reviewing.current = true
    setBusy(true)
    reset()
    try {
      const input = await bankStatementInput(values, source)
      const result = await reviewBankStatement(api, input, binding, canUse)
      setReviewed({ source: input, result })
    } catch (failure) { setError(failure) }
    finally { reviewing.current = false; setBusy(false) }
  }
  const result = binding?.reconcile ? reviewed?.result : undefined
  useEffect(() => {
    if (result) reviewHeading.current?.focus()
  }, [result])
  const newRows = result?.rows.filter(row => !row.duplicate).length ?? 0
  // A header without lines records a quiet period; lines that are all saved already add nothing to import.
  const canImport = reviewed && result && result.issues.length === 0 && !result.existingId
    && (newRows > 0 || result.rows.length === 0)
  return <>
    <form hidden={!binding?.reconcile || binding.selectedAccount?.archived} aria-busy={busy || mutation.busy}
      onSubmit={event => { void review(event) }}>
      <fieldset disabled={busy || mutation.busy} className="grid min-w-0 gap-4">
        {accountId ? <FormField label={t('cash.account')}><output>{binding?.selectedAccount?.title}</output></FormField>
          : <CashRecordPicker field={bankAccountField(values.accountId, t)} onChange={value => change('accountId', value)} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t('bank.endDate')} required><FinanceInput type="date" required value={values.endDate}
            onChange={event => change('endDate', event.target.value)} /></FormField>
          <FormField label={t('bank.closingAmount')} required><Input inputMode="decimal" required value={values.closingAmount}
            onChange={event => change('closingAmount', event.target.value)} /></FormField>
        </div>
        {paste ? <FormField label={t('bank.paste')} help={t('bank.csvHelp')} required>
          <Textarea required rows={6} value={source && 'text' in source ? source.text : ''}
            onChange={event => select({ text: event.target.value })} />
        </FormField> : <FormField label={t('bank.file')} help={t('bank.csvHelp')} required>
          <Input type="file" accept=".csv,text/csv" required onChange={event => {
            const file = event.target.files?.[0]
            select(file ? { file } : undefined)
          }} />
        </FormField>}
        <div className="flex flex-wrap gap-2">
          <button className="admin-button admin-button-primary" type="submit" disabled={!source || !canUse()}>
            {t('bank.review')}
          </button>
          <button type="button" className="admin-button admin-button-secondary" onClick={() => {
            setPaste(current => !current); select()
          }}>{t(paste ? 'bank.useFile' : 'bank.usePaste')}</button>
        </div>
      </fieldset>
    </form>
    {error instanceof Error && error.message === 'fileType' ? <p role="alert">{t('bank.fileType')}</p>
      : error ? <BankFeedback error={error} /> : null}
    {result ? <Section title={<span ref={reviewHeading} tabIndex={-1}>{t('bank.review')}</span>}
      description={t('bank.reviewHelp')}>
      {result.existingId && !result.issues.length ? <div className="grid justify-items-start gap-2">
        <p role="status">{t('bank.alreadyImported')}</p>
        <button type="button" className="admin-button admin-button-secondary"
          onClick={() => { if (canUse() && result.existingId) onOpen(result.existingId) }}>{t('bank.viewStatement')}</button>
      </div> : result.issues.length ? <ul role="alert" className="grid list-disc gap-1 pl-5">
        {result.issues.map((issue, index) => <li key={index}>{issue.row
          ? t('bank.rowIssue', { row: issue.row, message: t('bank.issue.' + issue.code) })
          : t('bank.issue.' + issue.code)}</li>)}
      </ul> : !result.rows.length ? <p role="status">{t('bank.emptyStatement')}</p>
        : !newRows ? <p role="status">{t('bank.noNewRows')}</p> : null}
      {result.rows.length > 0 ? <>
        <FinanceDataTable model={bankReviewModel(result.rows.slice((page - 1) * FINANCE_CASH_PAGE_SIZE,
          page * FINANCE_CASH_PAGE_SIZE), result.currency, i18n.language, t)} />
        <BankPager page={page} total={result.rows.length} onChange={setPage} />
      </> : null}
      {canImport ? <button type="button" className="admin-button admin-button-primary justify-self-start"
        disabled={busy || mutation.busy || !canUse()}
        onClick={() => { void mutation.run({ action: 'statementImport', source: reviewed.source }, onOpen) }}>
        {t('bank.saveImport')}
      </button> : null}
      {mutation.error ? <BankFeedback error={mutation.error} /> : null}
    </Section> : null}
  </>
}
