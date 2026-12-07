import { FinanceInput } from '../FinanceDateInput'
import { useState, type FormEvent } from 'react'
import type { PayrollCountryFacts, PayrollFactValues } from '@nessie/schemas/finance-payroll-live'
import { useTranslation } from 'react-i18next'
import { localizePayrollField } from '../../../../features/payroll/policy-localization'
import { payrollError } from '../../../../facades/finance-payroll/api'
import { usePayrollFacts, useSaveFacts } from '../../../../facades/finance-payroll/calculation'
import { Field, control, PayrollReadState, primary, type Employee, type PayrollSession, usePayrollCopy } from './shared'

export function CountryFacts({ person, session }: { person: Employee; session: PayrollSession }) {
  const { t } = usePayrollCopy()
  const [asOf, setAsOf] = useState(() => new Date().toLocaleDateString('en-CA'))
  const hasTerm = person.terms.some(term => term.effectiveOn <= asOf)
  const read = usePayrollFacts(person.id, asOf, hasTerm)
  return <>
    <Field label={t('from')}><FinanceInput className={control} type="date" value={asOf} required onChange={e => setAsOf(e.target.value)} /></Field>
    {!hasTerm ? <p>{t('needsTerms')}</p> : !read.data || !read.canUse() ? <PayrollReadState error={read.error} retry={read.refetch} /> :
      !read.data.policyVersion ? <p>{t('manualCountry')}</p> : <FactEditor key={asOf} facts={read.data}
        workerId={person.id} editable={session.home.allowedCommands.includes('terms')}
        canUse={() => session.canUse() && read.canUse()} refresh={read.refetch} />}
  </>
}

type FactValue = PayrollFactValues[string]
function FactControl({ field, value, change }: { field: ReturnType<typeof localizePayrollField>;
  value: FactValue; change: (value: FactValue) => void }) {
  const { t } = usePayrollCopy()
  const options = field.options ?? (field.kind === 'boolean' ? [true, false] : undefined)
  if (options) return <select className={control} value={value === null ? '' : JSON.stringify(value)}
    onChange={event => change(options.find(option => JSON.stringify(option) === event.target.value) ?? null)}>
    <option value="">{t('unknown')}</option>
    {options.map(option => <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
      {field.choices.find(choice => choice.value === option)?.label}
    </option>)}
  </select>
  const numeric = field.kind === 'number'
  return <FinanceInput className={control} type={numeric ? 'number' : field.kind === 'date' ? 'date' : 'text'}
    inputMode={field.kind === 'money' || field.kind === 'percentage' ? 'decimal' : undefined}
    value={value === null ? '' : String(value)} onChange={event =>
      change(event.target.value === '' ? null : numeric ? Number(event.target.value) : event.target.value)} />
}

function FactEditor({ facts, workerId, editable, refresh, canUse }: { facts: PayrollCountryFacts; workerId: string
  editable: boolean; refresh: () => void; canUse: () => boolean }) {
  const { t } = usePayrollCopy()
  const { t: policy } = useTranslation('payrollPolicy')
  const [initial] = useState(facts)
  const [changes, setChanges] = useState<PayrollFactValues>({})
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const write = useSaveFacts(workerId)
  const values = { ...initial.values, ...changes }
  const fields = initial.fields.filter(f => !f.when || values[f.when.key] === f.when.equals)
    .map(field => localizePayrollField(policy, facts.country, field))
  const stale = initial.revision !== facts.revision
  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !canUse() || !editable || stale || !initial.policyVersion) return
    setBusy(true)
    setError('')
    try {
      const visible = new Set(fields.map(field => field.key))
      await write({ effectiveFrom: initial.asOf, country: initial.country, policyVersion: initial.policyVersion, source,
        expectedRevision: initial.revision, values: Object.fromEntries(Object.entries(changes)
          .filter(([key]) => visible.has(key))) })
      if (canUse()) refresh()
    } catch (failure) { setError(payrollError(failure)) }
    finally { setBusy(false) }
  }
  return <form className="grid max-w-2xl gap-4" onSubmit={send}>
    <p>{t('rules', { version: facts.policyVersion })}</p>
    <fieldset disabled={!editable || busy} className="grid gap-4">
      {fields.map(field => <div key={field.key}>
        <Field label={field.label}><FactControl field={field} value={values[field.key] ?? null}
          change={value => setChanges(old => ({ ...old, [field.key]: value }))} /></Field>
        <p className="text-sm text-[color:var(--tx2)]">{field.help}</p>
        {field.required && values[field.key] == null && <p>{t('needsDetails')}</p>}
        {facts.evidence[field.key] && <p>{t('source')}: {facts.evidence[field.key]?.source} · {facts.evidence[field.key]?.effectiveFrom}</p>}
      </div>)}
    </fieldset>
    {editable && <>
      <Field label={t('source')}><input className={control} required maxLength={250} value={source} onChange={e => setSource(e.target.value)} /></Field>
      <div><button className={primary} disabled={!Object.keys(changes).length || busy || stale}>{t('saveDetails')}</button></div>
    </>}
    {(stale || error) && <p role="alert">{t(stale ? 'changed' : error)}</p>}
  </form>
}
