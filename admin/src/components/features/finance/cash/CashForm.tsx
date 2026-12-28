import { FinanceInput } from '../FinanceDateInput'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { isFinanceReceiptXml, type FinanceCashReceiptDetail, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { cashReceiptPath, duplicateCashReceipt } from '../../../../facades/finance-cash/receipts'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { cashFormDefaults, cashFormModel, type CashAction, type CashValues } from '../../../../facades/finance-cash/form'
import { cashTemplateValues } from '../../../../facades/finance-cash/template-presentation'
import { cashCommand, InvalidReceiptFile, receiptMime, receiptFileError, type ReceiptFileError } from '../../../../facades/finance-cash/commands'
import { scheduleFormContext, scheduleFormPreview, scheduleFormValues } from '../../../../facades/finance-cash/schedule-presentation'
import { useCashLabels } from '../../../../facades/finance-cash/classification-api'
import { cashErrorKey, conflictingCashSupplier, submitCash } from '../../../../facades/finance-cash/api'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { startCashReceiptUploadSuggestion } from '../../../../facades/finance-cash/receipt-category'
import { assertCurrentTeamContent, readTeamContentContext } from '../../../../lib/team-content-context'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { CashReceiptScan } from './CashReceiptScan'
import { CashReceiptOriginal } from './CashReceiptOriginal'
import { CashRecordPicker } from './CashRecordPicker'

export function CashForm({ action, selection, receipt, template, preferredCurrency, visible = true, suspended,
  canUse, pageTitle, onSaved, onCancel, onConflict, onDirty }: {
  action: CashAction; selection?: FinanceCashRow; receipt?: FinanceCashReceiptDetail
  preferredCurrency: string | null; pageTitle?: string
  template?: FinanceCashRow; visible?: boolean; suspended?: boolean; canUse: () => boolean
  onSaved: (resultId: string) => void; onCancel: () => void
  onDirty?: () => void; onConflict?: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const queryClient = useQueryClient()
  const scope = useFinancePageAdmission()
  const open = useOpenRoute()
  const fixedAccount = action === 'entry' || action === 'transfer' ? selection : undefined
  const defaults = template ?? (action === 'editTemplate' ? selection : undefined)
  const templateEditor = action === 'createTemplate' || action === 'editTemplate'
  const labels = useCashLabels(templateEditor || Boolean(template))
  const categories = labels.data?.labels.filter(label => label.group === 'category' && !label.archived)
    .map(label => ({ id: label.id, label: label.name }))
  const initialAccount = defaults?.accountId
    ? { id: defaults.accountId, title: defaults.account ?? '', currency: defaults.currency } : fixedAccount
  const [account, setAccount] = useState<FinanceCashRow | undefined>(initialAccount)
  const [destination, setDestination] = useState<FinanceCashRow | undefined>(defaults?.destinationId
    ? { id: defaults.destinationId, title: defaults.transferAccount ?? '', currency: defaults.destinationCurrency } : undefined)
  const [supplier, setSupplier] = useState<FinanceCashRow | undefined>(defaults?.template?.supplierId
    ? { id: defaults.template.supplierId, title: defaults.template.supplier ?? '' } : undefined)
  const [values, setValues] = useState<CashValues>(() => {
    const initial = cashFormDefaults(action, preferredCurrency, receipt)
    return { ...initial, templateKind: 'expense', date: action === 'reverseEntry' && selection?.date && selection.date > initial.date
      ? selection.date : initial.date, account: fixedAccount?.id ?? '', name: action === 'renameAccount' ? selection?.title ?? '' : '',
      ...scheduleFormValues(action, selection),
      ...cashTemplateValues(defaults) }
  })
  const [file, setFile] = useState<File>()
  const xml = file && isFinanceReceiptXml(receiptMime(file).data)
  const [scanning, setScanning] = useState(false)
  const [sourceVersion, setSourceVersion] = useState(0)
  const edited = useRef(new Set<string>())
  const priorScanValues = useRef<CashValues>({})
  const [fileError, setFileError] = useState<ReceiptFileError>()
  const [error, setError] = useState('')
  const [duplicate, setDuplicate] = useState<string>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const latestCanUse = useRef(canUse)
  latestCanUse.current = canUse
  const model = cashFormModel(action, values, t, selection, receipt, {
    sourceCurrency: account?.currency ?? selection?.currency,
    destinationCurrency: destination?.currency ?? selection?.destinationCurrency,
    categories, fromTemplate: Boolean(template),
  })
  const context = scheduleFormContext(action, i18n.language, t, selection)
  const preview = scheduleFormPreview(action, values, i18n.language, t, selection)
  const change = (key: string, value: string) => {
    if (action === 'receipt') edited.current.add(key)
    delete priorScanValues.current[key]
    onDirty?.()
    setValues(v => ({ ...v, [key]: value }))
    setError('')
    setDuplicate(undefined)
  }
  const fillFromScan = (facts: CashValues) => {
    const updates: CashValues = {}
    const preserveMoney = Boolean(values.currency && values.currency !== facts.currency
      && ['currency', 'amount', 'vatAmount'].some(key => edited.current.has(key)))
    for (const [key, value] of Object.entries(facts)) {
      if (edited.current.has(key)) continue
      if (preserveMoney && ['amount', 'currency', 'vatAmount'].includes(key)) continue
      priorScanValues.current[key] = values[key] ?? ''
      updates[key] = value
    }
    setValues(current => ({ ...current, ...updates }))
    setError('')
    setDuplicate(undefined)
  }
  const selectOriginal = (selected?: File) => {
    if (selected) onDirty?.()
    const restore = priorScanValues.current
    priorScanValues.current = {}
    setValues(current => ({ ...current, ...restore, suggestCategory: 'no' }))
    setScanning(false)
    setSourceVersion(version => version + 1)
    setFile(selected)
    setFileError(selected ? receiptFileError(selected) : undefined)
    setError('')
    setDuplicate(undefined)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending.current || scanning || !canUse()) return
    const uploadScope = readTeamContentContext()
    pending.current = true; setBusy(true); setError('')
    try {
      const command = await cashCommand(action, values, selection, file, receipt)
      assertCurrentTeamContent(uploadScope)
      const { resultId } = await submitCash(api, command, () => latestCanUse.current())
      if (command.action === 'receipt' && values.suggestCategory === 'yes') {
        startCashReceiptUploadSuggestion(queryClient, api, resultId, uploadScope)
      }
      onSaved(resultId)
    } catch (e) {
      if (e instanceof InvalidReceiptFile) {
        setFileError(e.reason)
        return
      }
      const problem = cashErrorKey(e)
      // Kept even when the page's short read lease renewed during the request: the id is
      // the selected team's own answer, and opening it is admitted again at the press.
      setDuplicate(action === 'supplier' ? conflictingCashSupplier(e, scope) : duplicateCashReceipt(e, scope))
      if (problem === 'conflict' || problem === 'matchedReceipt') onConflict?.()
      setError(problem)
    }
    finally { pending.current = false; setBusy(false) }
  }
  if (!visible || suspended) return null
  let description = context?.caption || model.context
  if (action === 'voidReceipt') description = t(receipt?.movement ? 'cash.voidPostedHelp' : 'cash.voidDraftHelp')
  if (action === 'postReceipt' && receipt) {
    const amount = formatNativeSummaryAmount(receipt.money.amount, i18n.language) + ' ' + receipt.money.currency
    description = t('cash.postReceiptHelp', { amount })
  }
  const option = (row?: FinanceCashRow) => row ? { id: row.id, label: row.title } : undefined
  const receiptSupplier = receipt?.supplierId && receipt.supplier
    ? { id: receipt.supplierId, label: receipt.supplier } : undefined
  const content = <>
    {model.notice ? <p>{model.notice}</p> : null}
    <form onSubmit={e => { void submit(e) }} data-nessie-private>
      <fieldset disabled={busy} className="flex min-w-0 max-w-2xl flex-wrap items-start gap-4 [&>*]:min-w-0 [&>*]:max-w-full [&>:not(.cash-short-field)]:basis-full">
        {model.fields.map(f => f.control === 'record' ? <CashRecordPicker key={f.id === 'destination' ? f.id + (account?.id ?? '') : f.id} field={f}
          currency={action === 'postReceipt' ? receipt?.money.currency : undefined}
          selectedOption={f.id === 'supplier' ? receiptSupplier ?? option(supplier)
            : f.id === 'account' ? option(account) : f.id === 'destination' ? option(destination) : undefined}
          excludeId={f.id === 'destination' ? account?.id : undefined} disabled={f.id === 'destination' && !account}
          onChange={(value, row) => {
            if (f.id === 'account') {
              setAccount(row); setDestination(undefined); change('destination', ''); change('receivedAmount', '')
            }
            if (f.id === 'destination') { setDestination(row); change('receivedAmount', '') }
            if (f.id === 'supplier') setSupplier(row)
            change(f.id, value)
          }} /> :
          <FormField key={f.id}
            className={['calendar', 'integer', 'decimal'].includes(f.control) || f.id === 'currency'
              ? 'cash-short-field basis-full sm:basis-48' : undefined} label={f.label} help={f.hint} required={f.required}
            error={f.control === 'attachment' && fileError
              ? t(fileError === 'oversized' ? 'cash.receiptTooLarge' : fileError === 'unsupported' ? 'cash.receiptFile' : 'intakeFiles.' + fileError)
              : undefined}>
            {f.control === 'choice' ? <Select value={f.value} required={f.required}
              disabled={f.id === 'suggestCategory' && (!file || Boolean(fileError) || Boolean(xml))} onChange={e => change(f.id, e.target.value)}>
              {f.id !== 'suggestCategory' ? <option value="">{t('cash.choose')}</option> : null}
              {f.options.map(o => <option value={o.id} key={o.id}>{o.label}</option>)}
            </Select> : f.control === 'attachment' ? <>
              <CashReceiptOriginal file={file} invalid={Boolean(fileError)} canUse={canUse} onChange={selectOriginal} />
              {file && !fileError && !xml && <CashReceiptScan key={sourceVersion} file={file} scope={scope}
                canUse={canUse} onBusy={setScanning} onRead={fillFromScan} />}
            </> : f.control === 'statement' ?
              <Textarea rows={6} value={f.value} required onChange={e => change(f.id, e.target.value)} /> :
              <FinanceInput type={f.control === 'calendar' ? 'date' : f.control === 'integer' ? 'number' : 'text'}
                inputMode={f.control === 'decimal' ? 'decimal' : undefined} required={f.required} value={f.value}
                min={f.control === 'integer' ? 1 : action === 'reverseEntry' && f.id === 'date' ? selection?.date
                  : action === 'voidReceipt' && f.id === 'date' ? receipt?.movement?.date : undefined} onChange={e => change(f.id, e.target.value)} />}
          </FormField>)}
        {context?.help ? <p>{context.help}</p> : null}
        {preview ? <div><strong>{preview.title}</strong>
          {preview.facts.map(f => <p key={f.label}>{f.value} · {f.label}</p>)}</div> : null}
        {labels.isError && model.fields.some(field => field.id === 'category') ?
          <p role="alert">{t('cash.' + cashErrorKey(labels.error))}</p> : null}
        {error ? <p role="alert">{t('cash.' + error)}</p> : null}
        {busy && action === 'receipt' ? <p role="status">{common('saving')}</p> : null}
        <div className="flex flex-wrap gap-2">
          {error === 'duplicateReceipt' && duplicate ? <button type="button" className="admin-button admin-button-secondary"
            onClick={() => { if (canUse()) { if (!onDirty) onCancel(); void open(cashReceiptPath(duplicate)) } }}>
            {t('cash.receiptLines.openKept')}
          </button> : null}
          {(error === 'duplicateSupplier' || error === 'supplierReferenceConflict') && duplicate ?
            <button type="button" className="admin-button admin-button-secondary"
              onClick={() => { if (canUse()) { if (!onDirty) onCancel(); void open(cashRecordPath('suppliers', duplicate)) } }}>
              {t('cash.openExistingSupplier')}
            </button> : null}
          <button type="submit" className="admin-button admin-button-primary" disabled={!canUse() || scanning || Boolean(fileError)}>{model.submitLabel}</button>
          <button type="button" className="admin-button admin-button-secondary" onClick={onCancel}>{common('cancel')}</button>
        </div>
      </fieldset>
    </form>
  </>
  return pageTitle === model.title ? <div className="grid min-w-0 gap-3">
    {description && <p className="text-sm text-[color:var(--tx2)]">{description}</p>}
    {content}
  </div> : <Section title={model.title} description={description}>{content}</Section>
}
