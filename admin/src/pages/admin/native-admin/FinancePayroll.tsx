import { useState } from 'react'
import type { PayrollSetupWorkspace } from '@nessie/schemas/finance-payroll-setup'
import { usePayrollSettings } from '../../../components/features/finance/payroll-setup/PayrollSetupPanel'
import { applicableVersion, useEmployerEditor } from '../../../components/features/finance/payroll-setup/EmployerForm'
import { usePayrollPreferences } from '../../../components/features/finance/payroll-setup/PayrollPreferences'
import type { FinanceSettingsTab } from '../../../navigation/finance-settings-paths'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { AdminContent } from './AdminContent'
import type { AccountFrame } from './AccountSection'
import { pick, textField } from './AdminFields'
import { useFinanceReadState, financeDay } from './FinanceFields'

type Setup = ReturnType<typeof usePayrollSettings>
type Panel = { frame: AccountFrame; model: Setup; data: PayrollSetupWorkspace }
type Employer = PayrollSetupWorkspace['employers'][number]

export function FinancePayroll({ section, ...frame }: AccountFrame & { section: FinanceSettingsTab }) {
  const state = useFinanceReadState()
  const model = usePayrollSettings()
  const { data, query, params, select, label, error, i18n } = model
  const items = [...frame.items]
  if (!data) return <AdminContent {...frame} items={[...items, ...state(query)]} />
  if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: label(error) })
  const panel = { frame: { ...frame, items }, data, model }
  if (section === 'payroll') return <Preferences {...panel} />
  const id = params.get('employer')
  if (id) {
    const employer = data.employers.find(e => e.id === id)
    if (employer || id === 'new' && data.canEdit) return <Details key={id} {...panel} employer={employer} />
    items.push({ id: 'back', kind: 'button', label: label('back'), run: () => select() })
  } else {
    const names = new Intl.DisplayNames(i18n.language, { type: 'region' })
    if (data.canEdit) items.push({ id: 'new', kind: 'button', label: label('addEmployer'), primary: true,
      run: () => select('new') })
    for (const row of data.employers) {
      const version = applicableVersion(row, data.today) ?? row.versions[0]
      items.push({ id: row.id, kind: 'row', label: version?.details.legalName ?? row.country,
        detail: [names.of(row.country), label('people'), row.people].join(' · '), run: () => select(row.id) })
    }
  }
  return <AdminContent {...frame} items={items} />
}

function Details({ frame, model, data, employer }: Panel & { employer?: Employer }) {
  const { saving, select, save } = model
  const { label, current, details, setDetails, country, setCountry, effectiveOn, setEffectiveOn, step,
    setStep, countries, countryName, advance } = useEmployerEditor(employer, data.today, save, () => select())
  const disabled = saving || !data.canEdit
  const items: AdminItem[] = [...frame.items, { id: 'employer', kind: 'row',
    label: current?.details.legalName ?? label('addEmployer') }]
  if (employer) items.push({ id: 'country', kind: 'row', label: countryName.of(country) ?? country,
    detail: label('fixedCountry') })
  if (step === 0) {
    items.push(pick('country', label('country'), country,
      countries.map(value => ({ value, label: countryName.of(value) ?? value })), setCountry))
    if (country) items.push({ id: 'intro', kind: 'notice', label: label('providerAmounts') })
  }
  if (step === 1 || employer) for (const key of ['legalName', 'registration', 'provider'] as const) {
    items.push(textField(key, label(key), details[key], value => setDetails({ ...details, [key]: value }),
      { disabled, required: key === 'legalName' }))
  }
  if (step >= 2) {
    const weekly = details.frequency === 'weekly'
    const choice = <T extends string>(id: string, value: T, options: readonly T[], change: (next: T) => void) =>
      disabled ? items.push({ id, kind: 'row', label: label(id), detail: label(value) })
        : items.push(pick(id, label(id), value, options.map(key => ({ value: key, label: label(key) })), change))
    choice('frequency', details.frequency, ['monthly', 'weekly'] as const,
      frequency => setDetails({ ...details, frequency, monthOffset: 0, payDay: 1 }))
    const day = label(weekly ? 'weekDay' : 'payDay')
    if (disabled) items.push({ id: 'day', kind: 'row', label: day, detail: String(details.payDay) })
    else items.push(pick('day', day, String(details.payDay), Array.from({ length: weekly ? 7 : 31 },
      (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
    next => setDetails({ ...details, payDay: Number(next) })))
    if (!weekly) choice('payMonth', details.monthOffset ? 'nextMonth' : 'sameMonth', ['sameMonth', 'nextMonth'] as const,
      value => setDetails({ ...details, monthOffset: value === 'nextMonth' ? 1 : 0 }))
    choice('weekend', details.weekend, ['previous', 'next', 'unchanged'] as const,
      weekend => setDetails({ ...details, weekend }))
    items.push(textField('bank', label('bankFormat'), details.bankFormat,
      bankFormat => setDetails({ ...details, bankFormat }), { disabled }))
    if (disabled) items.push({ id: 'from', kind: 'row', label: label('from'), detail: effectiveOn })
    else items.push(financeDay('from', label('from'), effectiveOn, setEffectiveOn))
  }
  items.push({ id: 'back', kind: 'button', label: label('back'), disabled: saving,
    run: () => step > 0 && !employer ? setStep(step - 1) : select() })
  if (data.canEdit) items.push({ id: 'save', kind: 'button', label: label(step < 2 ? 'continue' : 'save'),
    disabled: saving || !country || step > 0 && !details.legalName.trim(), primary: true, run: () => void advance() })
  if (employer) return <Departments frame={{ ...frame, items }} data={data} employer={employer} model={model} />
  return <AdminContent {...frame} items={items} />
}

function Departments({ frame, data, model, employer }: Panel & { employer: Employer }) {
  const { saving, save, label } = model
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [remove, setRemove] = useState('')
  const [replacement, setReplacement] = useState('')
  const current = employer.departments.find(dept => dept.id === remove)
  const items: AdminItem[] = [...frame.items, { id: 'departments', kind: 'row', label: label('departments') }]
  for (const dept of employer.departments) items.push({ id: dept.id, kind: 'row', label: dept.name,
    detail: [dept.costCode, label('people'), dept.people].join(' · '), choices: data.canEdit && !saving
      ? [{ id: 'remove', label: label('remove'), danger: true, run: () => { setRemove(dept.id); setReplacement('') } }]
      : undefined })
  if (data.canEdit && current) {
    const close = () => { if (!saving) setRemove('') }
    const fields: AdminItem[] = [{ id: 'dept', kind: 'row', label: current.name }]
    if (current.people > 0) fields.push(pick('move', label('moveTo'), replacement, employer.departments
      .filter(d => d.id !== current.id).map(d => ({ value: d.id, label: d.name })), setReplacement))
    if (model.error) fields.push({ id: 'error', kind: 'notice', tone: 'danger', label: label(model.error) })
    fields.push({ id: 'confirm', kind: 'button', label: label('remove'), danger: true, primary: true,
      disabled: saving || current.people > 0
        && !employer.departments.some(d => d.id !== current.id && d.id === replacement),
      run: () => void save({ action: 'archiveDepartment', departmentId: current.id,
        replacementId: replacement || null }).then(ok => { if (ok) setRemove('') }) },
    { id: 'back', kind: 'button', label: label('back'), disabled: saving, run: close })
    return <AdminContent {...frame} items={items} sheet={{ title: label('remove'), items: fields, close }} />
  }
  if (data.canEdit) items.push(textField('dept-name', label('name'), name, setName, { required: true, disabled: saving }),
    textField('dept-code', label('costCode'), code, setCode, { required: true, disabled: saving }),
    { id: 'add-dept', kind: 'button', label: label('addDepartment'), disabled: saving || !name.trim() || !code.trim(),
      run: () => void save({ action: 'department', employerId: employer.id, name, costCode: code }) })
  return <AdminContent {...frame} items={items} />
}

function Preferences({ frame, model: { saving, save }, data }: Panel) {
  const { label, settings, setSettings, effectiveOn, setEffectiveOn, countries, names,
    update } = usePayrollPreferences(data, save)
  const [difference, setDifference] = useState(String(settings.differencePercent))
  const [sequence, increment] = useState(0)
  const disabled = saving || !data.canEdit
  const items: AdminItem[] = [...frame.items, { id: 'approval', kind: 'row', label: label('approval') },
    { id: 'second', kind: 'switchRow', label: label('secondApprover'), checked: data.settings.secondApprover,
      run: disabled ? undefined : () => void update({ ...data.settings,
        secondApprover: !data.settings.secondApprover }, data.today) },
    textField('difference', label('difference'), difference, setDifference, { disabled, required: true, limit: 3 }),
    { id: 'regular', kind: 'row', label: label('regularItems') }]
  settings.regularItems.forEach((item, index) => {
    const change = (next: typeof item) => setSettings({ ...settings,
      regularItems: settings.regularItems.map((old, at) => at === index ? next : old) })
    const key = sequence + '-' + index
    items.push(textField('item-' + key, label('name'), item.name, name => change({ ...item, name }),
      { required: true, disabled }))
    if (disabled) items.push({ id: 'kind-' + key, kind: 'row', label: label('itemType'), detail: label(item.kind) })
    else items.push(pick('kind-' + key, label('itemType'), item.kind,
      (['earning', 'deduction', 'employerLiability'] as const).map(value => ({ value, label: label(value) })),
      kind => change({ ...item, kind })),
    { id: 'remove-' + key, kind: 'button', label: label('remove'), danger: true, run: () => {
      increment(sequence + 1)
      setSettings({ ...settings, regularItems: settings.regularItems.filter((_, at) => at !== index) })
    } })
  })
  if (!disabled) items.push({ id: 'add', kind: 'button', label: label('addItem'), run: () => setSettings({
    ...settings, regularItems: [...settings.regularItems, { name: '', kind: 'earning' }],
  }) }, financeDay('effective', label('from'), effectiveOn, setEffectiveOn),
  { id: 'save', kind: 'button', label: label('save'), primary: true,
    disabled: !/^\d{1,3}$/.test(difference) || Number(difference) > 100
      || settings.regularItems.some(i => !i.name.trim()),
    run: () => void update({ ...settings, differencePercent: Number(difference) }) })
  if (countries.length) items.push({ id: 'retention', kind: 'row', label: label('retention') })
  for (const country of countries) items.push({ id: 'retention-' + country, kind: 'row',
    label: names.of(country) ?? country, detail: label('askAccountant') })
  return <AdminContent {...frame} items={items} />
}
