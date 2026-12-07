import { FinanceInput } from '../FinanceDateInput'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinancePayableEntry } from '@nessie/schemas/finance-payables'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { submitPayable } from '../../../../facades/finance-payables/api'
import { payableCommand, payableFormModel, type PayableEditor } from '../../../../facades/finance-payables/form'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { CashRecordPicker } from '../cash/CashRecordPicker'
import { PayableEntryPicker } from './PayableEntryPicker'

export function PayableForm({ supplierId, editor, visible, stale, canUse, onCancel, onSaved, onConflict }: {
  supplierId: string; editor: PayableEditor; visible: boolean; stale: boolean; canUse: () => boolean;
  onCancel: () => void;
  onSaved: (id: string) => void; onConflict: () => void;
}) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [linkDebit, setLinkDebit] = useState(false)
  const [debit, setDebit] = useState<FinancePayableEntry>()
  const [values, setValues] = useState<Parameters<typeof payableFormModel>[1]>({})
  const model = payableFormModel(editor, values, t)
  const change = (id: keyof typeof values, value: string) => setValues(previous => ({ ...previous, [id]: value }))
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending.current || !canUse() || linkDebit && !debit) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const command = payableCommand(supplierId, editor, values, linkDebit ? debit : undefined)
      const result = await submitPayable(api, command, canUse)
      onSaved(result.resultId)
    } catch (cause) {
      const message = cashErrorKey(cause)
      setError(message)
      if (message === 'conflict' || message === 'accountArchived' || message === 'closedPeriod') onConflict()
    } finally { pending.current = false; setBusy(false) }
  }

  if (!visible) return null
  return <form className="grid max-w-xl gap-3" onSubmit={save}>
    {editor.action === 'payment' ? <FormField label={t('payables.paymentSource')}>
      <Select value={linkDebit ? 'existing' : 'new'} disabled={busy}
        onChange={event => { setLinkDebit(event.target.value === 'existing'); setDebit(undefined); setError('') }}>
        <option value="new">{t('payables.newDebit')}</option>
        <option value="existing">{t('payables.linkDebit')}</option>
      </Select>
    </FormField> : null}
    {linkDebit ? <p>{t('payables.linkDebitHelp')}</p> : model.notice ? <p>{model.notice}</p> : null}
    {editor.action === 'payment' && linkDebit ? <PayableEntryPicker supplierId={supplierId}
      billId={editor.bill.id} debit={debit} disabled={busy} onSelect={setDebit} /> : null}
    {model.fields.filter(field => !linkDebit || field.id === 'reference').map(field => field.control === 'record'
      ? <CashRecordPicker key={field.id} field={field} currency={field.currency}
        onChange={value => change(field.id, value)} disabled={busy} />
      : <FormField key={field.id} label={field.label} required={field.required}>
        {field.control === 'choice' ? <Select value={field.value} required={field.required}
          disabled={busy} onChange={event => change(field.id, event.target.value)}>
          <option value="">{t('cash.choose')}</option>
          {field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Select> : <FinanceInput type={field.control === 'calendar' ? 'date' : 'text'}
          inputMode={field.control === 'decimal' ? 'decimal' : undefined} value={field.value}
          min={field.minDate} maxLength={field.maxLength} required={field.required} disabled={busy}
          onChange={event => change(field.id, event.target.value)} />}
      </FormField>)}
    {stale || error ? <p role="alert">{t('cash.' + (stale ? 'conflict' : error))}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className="admin-button admin-button-primary" disabled={busy || !canUse() || linkDebit && !debit}>
        {linkDebit ? t('payables.linkDebit') : model.submitLabel}
      </button>
      <button type="button" className="admin-button admin-button-secondary" disabled={busy} onClick={onCancel}>
        {stale ? t('payables.reviewUpdatedBill') : common('cancel')}
      </button>
    </div>
  </form>
}
