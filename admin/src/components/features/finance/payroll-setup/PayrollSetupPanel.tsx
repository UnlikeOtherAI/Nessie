import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { PayrollSetupWorkspaceSchema } from '@nessie/schemas/finance-payroll-setup'
import { PayrollReceiptSchema } from '@nessie/schemas/finance-payroll-records'
import { ApiClientError } from '@nessie/client-core'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageRead, useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { submitFinanceOperation } from '../../../../facades/finance-cash/api'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { applicableVersion, button, EmployerForm, type Save } from './EmployerForm'
import { PayrollPreferences } from './PayrollPreferences'
import { Departments } from './Departments'

const path = '/api/finance/payroll/setup'
export default function PayrollSetupPanel({ section }: { section: 'employers' | 'payroll' }) {
  const { t, i18n } = useTranslation('finance')
  const label = (key: string) => t('payrollSetup.' + key)
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  const query = useFinancePageRead(['payroll-setup'], async () => {
    const result = PayrollSetupWorkspaceSchema.parse(await api.get(path))
    if (result.teamId !== scope.teamId || result.organizationId !== scope.organizationId) throw new Error('Payroll scope mismatch')
    return result
  }, true)
  const [params, setParams] = useSearchParams()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const select = (id?: string) => setParams(current => {
    const next = new URLSearchParams(current)
    if (id) next.set('employer', id)
    else next.delete('employer')
    return next
  })
  const data = query.canUse() ? query.data : undefined
  const save: Save = async command => {
    if (!data?.canEdit || saving || !query.canUse()) return false
    setSaving(true); setError('')
    try {
      await submitFinanceOperation(api, path, 'payroll-setup', command, query.canUse, value => PayrollReceiptSchema.parse(value))
      query.refetch()
      return true
    } catch (e) {
      setError(e instanceof ApiClientError && e.status === 409 ? 'conflict' : 'failed')
      return false
    } finally { setSaving(false) }
  }
  if (query.isError) return <p role="alert">{label(query.error instanceof ApiClientError && query.error.status === 403 ? 'denied' : 'failed')}
    <button type="button" className={button} onClick={query.refetch}>{t('cash.retry')}</button></p>
  if (!data) return <p role="status">{t('cash.loading')}</p>
  const id = params.get('employer')
  const employer = data.employers.find(e => e.id === id)
  const names = new Intl.DisplayNames(i18n.language, { type: 'region' })
  return <fieldset disabled={saving} className="grid min-w-0 gap-4">
    {error && <p role="alert">{label(error)}</p>}
    {section === 'payroll' ? <PayrollPreferences data={data} save={save}/> : id ? <>
      {employer || id === 'new' && data.canEdit ? <EmployerForm key={id} employer={employer} canEdit={data.canEdit}
        today={data.today} save={save} close={() => select()}/> : <button className={button} onClick={() => select()}>{label('back')}</button>}
      {employer && <Departments employer={employer} canEdit={data.canEdit} save={save}/>}
    </> : <Section title={label('employers')} actions={data.canEdit && <button className={button}
      onClick={() => select('new')}>{label('addEmployer')}</button>}>
      <DataTable label={label('employers')} expandable={false} rows={data.employers} rowKey={e => e.id}
        onRowClick={e => select(e.id)} columns={[
          { key: 'name', header: label('legalName'), render: e => (applicableVersion(e, data.today) ?? e.versions[0])?.details.legalName },
          { key: 'country', header: label('country'), render: e => names.of(e.country) },
          { key: 'people', header: label('people'), render: e => e.people },
        ]}/>
    </Section>}
  </fieldset>
}
