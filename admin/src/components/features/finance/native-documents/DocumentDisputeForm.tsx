import { FinanceInput } from '../FinanceDateInput'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeDispute, FinanceNativeDisputePrefix } from '@nessie/schemas/finance-native-disputes'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { invoiceDisputeCommand, invoiceDisputeParts, submitInvoiceDispute, disputeError,
  type DisputeFormValues, type InvoiceDisputeCommand, type IssuedInvoice }
  from '../../../../facades/finance-native-documents/disputes'
import { nativeDocumentMoney } from '../../../../facades/finance-native-documents/model'
import { isCurrentTeamContent, readTeamContentContext, runInTeamContent } from '../../../../lib/team-content-context'
import { Input, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

export function DocumentDisputeForm({ invoice, prefix, firstEffectiveDate, resolveTarget, canEdit,
  onRefresh, onSaved, onCancel }: {
  invoice: IssuedInvoice; prefix?: FinanceNativeDisputePrefix; resolveTarget?: FinanceNativeDispute;
  firstEffectiveDate: string;
  canEdit: () => boolean; onRefresh: () => void; onSaved: () => void; onCancel: () => void;
}) {
  const { t, i18n } = useTranslation('financeNativeDocuments', { keyPrefix: 'disputes' })
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const today = prefix?.coverage.effectiveThrough.slice(0, 10) ?? ''
  const [values, setValues] = useState<DisputeFormValues>({
    effectiveDate: today, reason: '', reference: '', amounts: {},
  })
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const attempt = useRef<InvoiceDisputeCommand | null>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { form.current?.querySelector('input')?.focus() }, [])
  const parts = useMemo(() => resolveTarget ? [] : invoiceDisputeParts(invoice), [invoice, resolveTarget])
  const update = (field: 'effectiveDate' | 'reason' | 'reference', value: string) => {
    setValues(previous => ({ ...previous, [field]: value }))
    setStatus('')
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending.current || !prefix || !canEdit()) return
    try {
      attempt.current ??= invoiceDisputeCommand(invoice, prefix, values, crypto.randomUUID(),
        crypto.randomUUID(), resolveTarget?.id)
    } catch { setStatus('invalid'); return }
    const command = attempt.current
    const content = readTeamContentContext()
    pending.current = true; setBusy(true); setStatus('')
    try {
      await runInTeamContent(content, () => submitInvoiceDispute(api, command))
      if (isCurrentTeamContent(content) && canEdit()) onSaved()
    } catch (error) {
      if (!isCurrentTeamContent(content) || !canEdit()) return
      const outcome = disputeError(error)
      if (outcome !== 'unconfirmed') attempt.current = null
      setStatus(outcome)
      if (outcome === 'changed') onRefresh()
    } finally { pending.current = false; setBusy(false) }
  }
  if (!prefix || !canEdit()) return null
  return <form ref={form} className="grid min-w-0 gap-3" onSubmit={event => { void submit(event) }}>
    {resolveTarget ? <p className="font-medium">{t('resolveReason', { reason: resolveTarget.reason })}</p> : null}
    <fieldset disabled={busy || Boolean(attempt.current)} className="grid min-w-0 gap-4">
      {parts.length ? <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-2 text-sm font-medium">{t('amounts')}</legend>
        <p className="text-sm text-[color:var(--tx2)]">{t('amountsHelp')}</p>
        <div className="grid gap-3 sm:grid-cols-2">{parts.map(part => {
          const amount = nativeDocumentMoney(part.money, i18n.language)
          const label = part.kind === 'net' ? t('netPart', { line: part.description, amount })
            : part.taxRate ? t('taxPart', { line: part.description, rate: part.taxRate, amount })
              : t('taxPartWithoutRate', { line: part.description, amount })
          return <FormField key={part.key} label={label}>
            <Input inputMode="decimal" value={values.amounts[part.key] ?? ''} maxLength={24}
              onChange={event => {
                const value = event.target.value
                setValues(previous => ({ ...previous, amounts: { ...previous.amounts, [part.key]: value } }))
                setStatus('')
              }} />
          </FormField>
        })}</div>
      </fieldset> : null}
      <FormField label={t('date')} required>
        <FinanceInput type="date" min={resolveTarget?.effectiveDate ?? firstEffectiveDate} max={today} required
          value={values.effectiveDate} onChange={event => update('effectiveDate', event.target.value)} />
      </FormField>
      <FormField label={t('reason')} required>
        <Textarea rows={2} maxLength={500} required value={values.reason}
          onChange={event => update('reason', event.target.value)} />
      </FormField>
      <FormField label={t('reference')} help={t('referenceHelp')} required>
        <Input value={values.reference} maxLength={500} required
          onChange={event => update('reference', event.target.value)} />
      </FormField>
    </fieldset>
    {status ? <p role="alert">{t(status)}</p> : null}
    {busy ? <p role="status">{t('saving')}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className="admin-button admin-button-primary admin-button-wrap min-h-11"
        disabled={busy || !canEdit()}>
        {t(attempt.current ? 'retrySave' : resolveTarget ? 'resolve' : 'record')}</button>
      <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11" disabled={busy}
        onClick={attempt.current ? () => { onCancel(); onRefresh() } : onCancel}>
        {attempt.current ? t('checkHistory') : common('cancel')}</button>
    </div>
  </form>
}
