import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceCashRow } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { cashFormModel, type CashAction, type CashValues } from '../../../../facades/finance-cash/form'
import { cashCommand } from '../../../../facades/finance-cash/commands'
import { cashErrorKey, submitCash } from '../../../../facades/finance-cash/api'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { CashRecordPicker } from './CashRecordPicker'

export function CashForm({ action, selection, preferredCurrency, canUse, onSaved, onCancel }: {
  action: CashAction; selection?: FinanceCashRow; preferredCurrency: string | null; canUse: () => boolean
  onSaved: (resultId: string) => void; onCancel: () => void
}) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const fixedAccount = action === 'entry' || action === 'transfer' ? selection : undefined
  const [account, setAccount] = useState<FinanceCashRow | undefined>(fixedAccount)
  const [values, setValues] = useState<CashValues>(() => {
    const today = new Date().toLocaleDateString('sv-SE')
    return { date: action === 'reverseEntry' && selection?.date && selection.date > today ? selection.date : today,
      account: fixedAccount?.id ?? '', name: action === 'renameAccount' ? selection?.title ?? '' : '',
      currency: preferredCurrency ?? '', interval: '1', unit: 'month', opening: '0' }
  })
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const model = cashFormModel(action, values, t, selection)
  const change = (key: string, value: string) => { setValues(v => ({ ...v, [key]: value })); setError('') }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending.current || !canUse()) return
    pending.current = true; setBusy(true); setError('')
    try {
      const command = await cashCommand(action, values, selection, file)
      onSaved(await submitCash(api, command, canUse))
    } catch (e) { setError(cashErrorKey(e)) }
    finally { pending.current = false; setBusy(false) }
  }
  return <Section title={model.title} description={model.context}>
    {model.notice ? <p>{model.notice}</p> : null}
    <form onSubmit={e => { void submit(e) }} data-nessie-private>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {model.fields.map(f => f.control === 'record' ? <CashRecordPicker key={f.id === 'destination' ? f.id + (account?.id ?? '') : f.id} field={f}
          accountId={f.id === 'entry' ? selection?.accountId : undefined}
          currency={f.id === 'destination' ? account?.currency : undefined}
          excludeId={f.id === 'destination' ? account?.id : undefined} disabled={f.id === 'destination' && !account}
          onChange={(value, row) => {
            if (f.id === 'account') { setAccount(row); change('destination', '') }
            change(f.id, value)
          }} /> :
          <FormField key={f.id} label={f.label} help={f.hint} required={f.required}>
            {f.control === 'choice' ? <Select value={f.value} required={f.required} onChange={e => change(f.id, e.target.value)}>
              <option value="">{t('cash.choose')}</option>{f.options.map(o => <option value={o.id} key={o.id}>{o.label}</option>)}
            </Select> : f.control === 'attachment' ? <Input type="file" accept="application/pdf,image/jpeg,image/png" required
              onChange={e => setFile(e.target.files?.[0])} /> : f.control === 'statement' ?
              <Textarea rows={6} value={f.value} required onChange={e => change(f.id, e.target.value)} /> :
              <Input type={f.control === 'calendar' ? 'date' : f.control === 'integer' ? 'number' : 'text'}
                inputMode={f.control === 'decimal' ? 'decimal' : undefined} required={f.required} value={f.value}
                min={f.control === 'integer' ? 1 : action === 'reverseEntry' && f.id === 'date' ? selection?.date : undefined} onChange={e => change(f.id, e.target.value)} />}
          </FormField>)}
        {error ? <p role="alert">{t('cash.' + error)}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="admin-button admin-button-primary" disabled={!canUse()}>{model.submitLabel}</button>
          <button type="button" className="admin-button admin-button-secondary" onClick={onCancel}>{common('cancel')}</button>
        </div>
      </fieldset>
    </form>
  </Section>
}
