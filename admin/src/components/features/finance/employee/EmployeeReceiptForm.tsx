import { FinanceInput } from '../FinanceDateInput'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmployeeReceiptFactsSchema, isFinanceReceiptXml, type EmployeeReceiptRow } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { receiptFileError, receiptMime, receiptOriginal } from '../../../../facades/finance-cash/commands'
import type { CashValues } from '../../../../facades/finance-cash/form'
import { receiptScanUpdates } from '../../../../facades/finance-cash/receipt-scan'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { CashReceiptOriginal } from '../cash/CashReceiptOriginal'
import { CashReceiptScan } from '../cash/CashReceiptScan'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { readReceiptDraft, writeReceiptDraft } from './receipt-draft'
import { ownApi } from './useEmployeeFinance'

export function EmployeeReceiptForm({ row, canUse, onSaved, draftId }: {
  draftId?: string; row?: EmployeeReceiptRow; canUse: () => boolean; onSaved: (id: string) => void
}) {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  const session = useOptionalAuthSession()
  const draftKey = row ? ['returned', row.id, row.revision] : draftId
  const slot = draftKey && JSON.stringify([scope.organizationId, scope.teamId,
    scope.principalId, session?.me?.session.sessionId, draftKey])
  const [loaded, setLoaded] = useState(!slot)
  const [uncertain, setUncertain] = useState(false)
  const saved = useRef(false)
  const [values, setValues] = useState<CashValues>(row ? { merchant: row.facts.merchant ?? '', date: row.facts.date,
    amount: row.facts.money.amount, currency: row.facts.money.currency, description: row.facts.label,
    vatAmount: row.facts.vatAmount ?? '', paidBy: row.facts.paidBy } : {})
  const [file, setFile] = useState<File>()
  const [generation, setGeneration] = useState(0)
  const edited = useRef(new Set<string>())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [key] = useState(() => draftId ?? crypto.randomUUID())
  useEffect(() => {
    if (!slot) return
    let active = true
    void readReceiptDraft(slot).then(draft => {
      if (!active || !draft) return
      setValues(draft.values)
      setFile(draft.file)
      edited.current = new Set(draft.edited)
      setUncertain(draft.uncertain)
    }).catch(() => undefined).finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [slot])
  useEffect(() => {
    if (!slot || !loaded || saved.current) return
    void writeReceiptDraft(slot, { values, file, uncertain, edited: [...edited.current], updated: Date.now() })
      .catch(() => setError('deviceDraft'))
  }, [slot, loaded, values, file, uncertain])
  const check = async () => {
    if (!canUse() || busy) return
    setBusy(true)
    try {
      const proof = await api.get<{ receipt: { id: string } | null }>(ownApi + '/requests/' + key)
      if (!canUse()) return
      if (proof.receipt) {
        saved.current = true
        if (slot) await writeReceiptDraft(slot).catch(() => undefined)
        onSaved(proof.receipt.id)
      } else { setUncertain(false); setError('') }
    } catch { setError('unavailable') } finally { setBusy(false) }
  }
  const update = (field: string, value: string) => {
    edited.current.add(field)
    setValues(v => ({ ...v, [field]: value }))
  }
  const invalid = Boolean(file && receiptFileError(file))
  const submit = async (form: FormData) => {
    if (busy || !canUse()) return
    setBusy(true)
    setError('')
    try {
      const facts = EmployeeReceiptFactsSchema.parse({
        label: form.get('description'), merchant: form.get('merchant') || null,
        date: form.get('date'), money: { amount: form.get('amount'), currency: form.get('currency') },
        vatAmount: form.get('vatAmount') || null, paidBy: form.get('paidBy') })
      const id = await runInAdmittedTeamContent(readTeamContentContext(), async () => {
        if (row) {
          await api.post(ownApi + '/' + row.id + '/resend', { revision: row.revision, facts })
          return row.id
        }
        const source = await receiptOriginal(file)
        if (!canUse()) throw new Error('unavailable')
        const result = await api.post<{ id: string }>(ownApi, { key, facts, source })
        return result.id
      })
      saved.current = true
      if (slot) await writeReceiptDraft(slot).catch(() => undefined)
      onSaved(id)
    } catch (failure) {
      const reason = cashErrorKey(failure)
      if (!row && reason === 'unavailable') setUncertain(true)
      setError(reason)
    }
    finally { setBusy(false) }
  }
  if (!loaded) return <p role="status">{t('cash.loading')}</p>
  if (uncertain) return <div role="status"><p>{t('employee.uncertain')}</p>
    <button className="admin-button admin-button-primary" disabled={busy} onClick={() => { void check() }}>{t('employee.check')}</button></div>
  return <form className="grid max-w-2xl gap-4" onSubmit={event => {
    event.preventDefault()
    void submit(new FormData(event.currentTarget))
  }}>
    {!row && <FormField label={t('cash.original')} required error={invalid ? t('cash.receiptFile') : undefined}>
      <CashReceiptOriginal file={file} invalid={invalid} canUse={canUse} onChange={value => {
        setFile(value); setGeneration(v => v + 1); setScanning(false)
        setValues(old => Object.fromEntries(Object.entries(old).filter(([field]) => edited.current.has(field))))
      }} />
    </FormField>}
    {file && !invalid && !isFinanceReceiptXml(receiptMime(file).data) && <CashReceiptScan key={generation}
      file={file} scope={scope} path={ownApi + '/scan'}
      canUse={canUse} onBusy={setScanning} onRead={facts => setValues(current => ({
        ...current, ...receiptScanUpdates(current, edited.current, facts),
      }))} />}
    {(file || row) && <>
      {(['merchant', 'date', 'amount', 'vatAmount', 'description'] as const).map(field =>
        <FormField key={field} label={t('cash.' + field)}><FinanceInput name={field}
          required={['description', 'date', 'amount'].includes(field)}
          type={field === 'date' ? 'date' : 'text'} inputMode={field === 'amount' || field === 'vatAmount' ? 'decimal' : undefined}
          value={values[field] ?? ''} onChange={e => update(field, e.target.value)} /></FormField>)}
      <FormField label={t('cash.currency')}><Select name="currency" required value={values.currency ?? ''}
        onChange={e => update('currency', e.target.value)}>
        <option value="">{t('cash.choose')}</option>{FinanceCurrencySchema.options.map(v => <option key={v}>{v}</option>)}</Select></FormField>
      <FormField label={t('employee.whoPaid')}><Select name="paidBy" required value={values.paidBy ?? ''}
        onChange={e => update('paidBy', e.target.value)}>
        <option value="">{t('cash.choose')}</option><option value="employee">{t('employee.personal')}</option>
        <option value="company">{t('employee.company')}</option></Select></FormField>
      <button className="admin-button admin-button-primary" disabled={!canUse() || invalid || busy || scanning}>{t('employee.submit')}</button>
    </>}
    {error && <p role="alert">{t(error === 'deviceDraft' ? 'employee.deviceDraft' : error === 'unavailable' ? 'employee.uncertain' : 'cash.' + error)}</p>}
  </form>
}
