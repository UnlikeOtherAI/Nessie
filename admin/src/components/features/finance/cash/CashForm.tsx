import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceCashRow } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { cashFormModel, type CashAction, type CashValues } from '../../../../facades/finance-cash/form'
import { cashCommand } from '../../../../facades/finance-cash/commands'
import { scheduleFormContext, scheduleFormPreview, scheduleFormValues } from '../../../../facades/finance-cash/schedule-presentation'
import { cashErrorKey, submitCash } from '../../../../facades/finance-cash/api'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { CashRecordPicker } from './CashRecordPicker'

export function CashForm({ action, selection, preferredCurrency, canUse, onSaved, onCancel, visible = true }: {
  action: CashAction; selection?: FinanceCashRow; preferredCurrency: string | null; canUse: () => boolean
  onSaved: () => void; onCancel: () => void; visible?: boolean
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const [values, setValues] = useState<CashValues>(() => ({ date: new Date().toLocaleDateString('sv-SE'),
    currency: preferredCurrency ?? '', interval: '1', unit: 'month', opening: '0', ...scheduleFormValues(action, selection) }))
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const model = cashFormModel(action, values, t, selection)
  const context = scheduleFormContext(action, i18n.language, t, selection)
  const preview = scheduleFormPreview(action, values, i18n.language, t, selection)
  const change = (key: string, value: string) => { setValues(v => ({ ...v, [key]: value })); setError('') }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending.current || !canUse()) return
    pending.current = true; setBusy(true); setError('')
    try {
      const command = await cashCommand(action, values, selection, file)
      await submitCash(api, command, canUse)
      onSaved()
    } catch (e) { setError(cashErrorKey(e)) }
    finally { pending.current = false; setBusy(false) }
  }
  if (!visible) return null
  return <Section title={model.title} description={context?.caption || selection?.title}>
    <form onSubmit={e => { void submit(e) }} data-nessie-private>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {model.fields.map(f => f.control === 'record' ? <CashRecordPicker key={f.id} field={f}
          accountId={f.id === 'entry' ? selection?.accountId : undefined} onChange={v => change(f.id, v)} /> :
          <FormField key={f.id} label={f.label} help={f.hint} required={f.required}>
            {f.control === 'choice' ? <Select value={f.value} required={f.required} onChange={e => change(f.id, e.target.value)}>
              <option value="">{t('cash.choose')}</option>{f.options.map(o => <option value={o.id} key={o.id}>{o.label}</option>)}
            </Select> : f.control === 'attachment' ? <Input type="file" accept="application/pdf,image/jpeg,image/png" required
              onChange={e => setFile(e.target.files?.[0])} /> : f.control === 'statement' ?
              <Textarea rows={6} value={f.value} required onChange={e => change(f.id, e.target.value)} /> :
              <Input type={f.control === 'calendar' ? 'date' : f.control === 'integer' ? 'number' : 'text'}
                inputMode={f.control === 'decimal' ? 'decimal' : undefined} required={f.required} value={f.value}
                min={f.control === 'integer' ? 1 : undefined} onChange={e => change(f.id, e.target.value)} />}
          </FormField>)}
        {context?.help ? <p>{context.help}</p> : null}
        {preview ? <div><strong>{preview.title}</strong>
          {preview.facts.map(f => <p key={f.label}>{f.value} · {f.label}</p>)}</div> : null}
        {error ? <p role="alert">{t('cash.' + error)}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="admin-button admin-button-primary" disabled={!canUse()}>{model.submitLabel}</button>
          <button type="button" className="admin-button admin-button-secondary" onClick={onCancel}>{common('cancel')}</button>
        </div>
      </fieldset>
    </form>
  </Section>
}
