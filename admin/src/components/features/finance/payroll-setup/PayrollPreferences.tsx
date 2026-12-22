import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PayrollSetupWorkspace } from '@nessie/schemas/finance-payroll-setup'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { button, type Save } from './EmployerForm'

export function usePayrollPreferences(data: PayrollSetupWorkspace, save: Save) {
  const { t, i18n } = useTranslation('finance')
  const label = (key: string) => t('payrollSetup.' + key)
  const [settings, setSettings] = useState(data.settings)
  const [revision] = useState(data.revision)
  const [effectiveOn, setEffectiveOn] = useState(data.today)
  const countries = [...new Set(data.employers.map(e => e.country))]
  const names = new Intl.DisplayNames(i18n.language, { type: 'region' })
  const update = (next: typeof settings, date = effectiveOn) => save({ action: 'settings',
    expectedRevision: revision, effectiveOn: date, settings: next })
  return { label, settings, setSettings, effectiveOn, setEffectiveOn, countries, names, update }
}

export function PayrollPreferences({ data, save }: { data: PayrollSetupWorkspace; save: Save }) {
  const { label, settings, setSettings, effectiveOn, setEffectiveOn, countries, names, update } =
    usePayrollPreferences(data, save)
  return <>
    <Section title={label('approval')}>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" role="switch" checked={data.settings.secondApprover}
        disabled={!data.canEdit} onChange={e => void update({ ...data.settings,
          secondApprover: e.target.checked }, data.today)}/>
        {label('secondApprover')}</label>
    </Section>
    <form className="grid max-w-lg gap-4" onSubmit={e => { e.preventDefault(); void update(settings) }}>
      <FormField label={label('difference')}><Input type="number" min="0" max="100" required disabled={!data.canEdit}
        value={settings.differencePercent} onChange={e => setSettings({ ...settings,
          differencePercent: Number(e.target.value) })}/></FormField>
      <Section title={label('regularItems')}>{settings.regularItems.map((item, index) => {
        const set = (value: typeof item) => setSettings({ ...settings,
          regularItems: settings.regularItems.map((v, i) => i === index ? value : v) })
        return <div className="grid gap-2 sm:grid-cols-3" key={index}>
          <FormField label={label('name')}><Input value={item.name} disabled={!data.canEdit} required onChange={e => set({ ...item, name: e.target.value })}/></FormField>
          <FormField label={label('itemType')}><Select disabled={!data.canEdit} value={item.kind}
            onChange={e => set({ ...item, kind: e.target.value as typeof item.kind })}>
            {(['earning','deduction','employerLiability'] as const).map(kind => <option key={kind} value={kind}>{label(kind)}</option>)}
          </Select></FormField>
          {data.canEdit && <button type="button" className={button} onClick={() => setSettings({ ...settings,
            regularItems: settings.regularItems.filter((_, i) => i !== index) })}>{label('remove')}</button>}
        </div>
      })}{data.canEdit && <button type="button" className={button} onClick={() => setSettings({ ...settings,
        regularItems: [...settings.regularItems, { name: '', kind: 'earning' }] })}>{label('addItem')}</button>}</Section>
      {data.canEdit && <><FormField label={label('from')}><FinanceInput type="date" value={effectiveOn} required
        onChange={e => setEffectiveOn(e.target.value)}/></FormField><button className={button}>{label('save')}</button></>}
    </form>
    <Section title={label('retention')}>{countries.map(code => <p key={code}>{names.of(code)} · {label('askAccountant')}</p>)}</Section>
  </>
}
