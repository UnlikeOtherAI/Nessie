import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PayrollSetupCommand, PayrollSetupWorkspace } from '@nessie/schemas/finance-payroll-setup'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'

type Employer = PayrollSetupWorkspace['employers'][number]
export type Save = (command: PayrollSetupCommand) => Promise<boolean>
export const button = 'admin-button admin-button-secondary min-h-11'
export function applicableVersion(employer: Employer, today: string) {
  return employer.versions.filter(v => v.effectiveOn <= today)
    .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn) || b.revision - a.revision)[0]
}
export function useEmployerEditor(employer: Employer | undefined, today: string, save: Save, close: () => void) {
  const { t, i18n } = useTranslation('finance')
  const label = (key: string) => t('payrollSetup.' + key)
  const current = employer && (applicableVersion(employer, today) ?? employer.versions[0])
  const [details, setDetails] = useState(current?.details ?? { legalName: '', registration: '', provider: '', bankFormat: '',
    payDay: 28, frequency: 'monthly' as const, monthOffset: 0 as const, weekend: 'previous' as const })
  const [country, setCountry] = useState(employer?.country ?? '')
  const [effectiveOn, setEffectiveOn] = useState(current && current.effectiveOn > today ? current.effectiveOn : today)
  const [step, setStep] = useState(employer ? 3 : 0)
  const countries = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB'.split(' ')
  const countryName = new Intl.DisplayNames(i18n.language, { type: 'region' })
  const advance = async () => {
    if (step < 2) { setStep(step + 1); return }
    const ok = await save(employer ? { action: 'details', employerId: employer.id, expectedRevision: employer.revision, details, effectiveOn }
      : { action: 'employer', country, details, effectiveOn })
    if (ok) close()
  }
  return { label, current, details, setDetails, country, setCountry, effectiveOn, setEffectiveOn, step,
    setStep, countries, countryName, advance }
}

export function EmployerForm({ employer, today, canEdit, save, close }: {
  employer?: Employer; today: string; canEdit: boolean; save: Save; close: () => void
}) {
  const { label, current, details, setDetails, country, setCountry, effectiveOn, setEffectiveOn, step,
    setStep, countries, countryName, advance } = useEmployerEditor(employer, today, save, close)
  return <Section title={employer ? current?.details.legalName : label('addEmployer')}>
    <form className="grid max-w-lg gap-3" onSubmit={async event => {
      event.preventDefault()
      await advance()
    }}>
      {(step === 0 || employer) && <FormField label={label('country')}><Select value={country} disabled={!!employer} required
        onChange={e => setCountry(e.target.value)}><option value=""/>{countries.map(code =>
          <option key={code} value={code}>{countryName.of(code)}</option>)}</Select></FormField>}
      {country && step === 0 && <p>{label('providerAmounts')}</p>}
      {employer && <p>{label('fixedCountry')}</p>}
      {(step === 1 || employer) && (['legalName', 'registration', 'provider'] as const).map(key =>
        <FormField key={key} label={label(key)}><Input value={details[key]} disabled={!canEdit} required={key === 'legalName'}
          onChange={e => setDetails({ ...details, [key]: e.target.value })}/></FormField>)}
      {step >= 2 && <>
        <FormField label={label('frequency')}><Select value={details.frequency} disabled={!canEdit}
          onChange={e => setDetails({ ...details, frequency: e.target.value === 'weekly' ? 'weekly' : 'monthly', monthOffset: 0, payDay: 1 })}>
          {(['monthly', 'weekly'] as const).map(value => <option key={value} value={value}>{label(value)}</option>)}</Select></FormField>
        <FormField label={label(details.frequency === 'weekly' ? 'weekDay' : 'payDay')}><Input type="number" min={1}
          max={details.frequency === 'weekly' ? 7 : 31} required disabled={!canEdit} value={details.payDay}
          onChange={e => setDetails({ ...details, payDay: Number(e.target.value) })}/></FormField>
        {details.frequency === 'monthly' && <FormField label={label('payMonth')}><Select disabled={!canEdit}
          value={details.monthOffset} onChange={e => setDetails({ ...details, monthOffset: e.target.value === '1' ? 1 : 0 })}>
          <option value="0">{label('sameMonth')}</option><option value="1">{label('nextMonth')}</option></Select></FormField>}
        <FormField label={label('weekend')}><Select value={details.weekend} disabled={!canEdit}
          onChange={e => setDetails({ ...details, weekend: e.target.value as typeof details.weekend })}>
          {(['previous', 'next', 'unchanged'] as const).map(value => <option key={value} value={value}>{label(value)}</option>)}</Select></FormField>
        <FormField label={label('bankFormat')}><Input disabled={!canEdit} value={details.bankFormat}
          onChange={e => setDetails({ ...details, bankFormat: e.target.value })}/></FormField>
        <FormField label={label('from')}><FinanceInput type="date" disabled={!canEdit} required value={effectiveOn}
          onChange={e => setEffectiveOn(e.target.value)}/></FormField>
      </>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => step > 0 && !employer ? setStep(step - 1) : close()}>{label('back')}</button>
        {canEdit && <button type="submit" className="admin-button admin-button-primary min-h-11">{label(step < 2 ? 'continue' : 'save')}</button>}
      </div>
    </form>
  </Section>
}
