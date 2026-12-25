import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PayrollSetupWorkspace } from '@nessie/schemas/finance-payroll-setup'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { button, type Save } from './EmployerForm'
export function Departments({ employer, save, canEdit }: {
  employer: PayrollSetupWorkspace['employers'][number]; save: Save; canEdit: boolean
}) {
  const { t } = useTranslation('finance')
  const label = (key: string) => t('payrollSetup.' + key)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [remove, setRemove] = useState('')
  const [replacement, setReplacement] = useState('')
  const current = employer.departments.find(d => d.id === remove)
  return <Section title={label('departments')}>
    <DataTable stackBelowSm viewportClassName="finance-table" label={label('departments')} expandable={false} rows={employer.departments} rowKey={row => row.id} columns={[
      { key: 'name', header: label('name'), render: d => d.name },
      { key: 'code', header: label('costCode'), render: d => d.costCode },
      { key: 'people', header: label('people'), render: d => d.people },
      ...(canEdit ? [{ key: 'remove', header: '', render: (d: typeof employer.departments[number]) =>
        <button type="button" className={button} onClick={() => { setRemove(d.id); setReplacement('') }}>{label('remove')}</button> }] : []),
    ]}/>
    {canEdit && (current ? <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault()
      if (await save({ action: 'archiveDepartment', departmentId: current.id, replacementId: replacement || null })) setRemove('')
    }}><p>{current.name}</p>{current.people > 0 && <FormField label={label('moveTo')}><Select required value={replacement}
      onChange={e => setReplacement(e.target.value)}><option value=""/>{employer.departments.filter(d => d.id !== current.id)
        .map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></FormField>}
      <div><button type="button" className={button} onClick={() => setRemove('')}>{label('back')}</button>
        <button className={button}>{label('remove')}</button></div></form> :
      <form className="grid max-w-lg gap-3" onSubmit={async e => {
        e.preventDefault()
        if (await save({ action: 'department', employerId: employer.id, name, costCode: code })) { setName(''); setCode('') }
      }}><FormField label={label('name')}><Input required value={name} onChange={e => setName(e.target.value)}/></FormField>
        <FormField label={label('costCode')}><Input required value={code} onChange={e => setCode(e.target.value)}/></FormField>
        <button className={button}>{label('addDepartment')}</button></form>)}
  </Section>
}
