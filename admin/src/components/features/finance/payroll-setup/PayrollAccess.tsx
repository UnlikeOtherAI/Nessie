import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { payrollSelfAssignmentHeader, PayrollRoleSchema, PayrollRolesWorkspaceSchema, type PayrollRole } from '@nessie/schemas/finance-payroll-setup'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useScopedFinanceRead } from '../../../../facades/finance-shared/read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'
import { Button } from '../../../primitives/Button'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { FinanceReadState } from '../FinanceReadState'

const path = '/api/v1/finance/access/payroll'
type Assignment = { roles: PayrollRole[]; departmentIds: string[] | null }

export function usePayrollPermissions() {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const { organizationId, teamId } = useFinancePageAdmission()
  const query = useScopedFinanceRead(['payroll-roles'], path, PayrollRolesWorkspaceSchema, {
    headers: { [payrollSelfAssignmentHeader]: '1' },
    scopeError: 'Payroll scope changed',
  })
  const [userId, select] = useState('')
  const [draft, edit] = useState<{ previous: Assignment; assignment: Assignment }>()
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'failed'>()
  const data = query.canUse() ? query.data : undefined
  const member = data?.members.find(person => person.userId === userId)
  const available = member?.selfAssignable ?? data?.available ?? []
  const selected = draft?.assignment ?? member?.assignment
  function update(assignment: Assignment) {
    if (member) edit({ previous: draft?.previous ?? member.assignment, assignment })
    setNotice(undefined)
  }
  async function save() {
    if (!draft || !member || !query.canUse() || saving) return
    setSaving(true)
    try {
      await runInAdmittedTeamContent(readTeamContentContext(), () => api.put(path,
        { organizationId, teamId, userId, ...draft }))
      if (query.canUse()) setNotice('saved')
    } catch { if (query.canUse()) setNotice('failed') }
    finally { setSaving(false); edit(undefined); query.refetch() }
  }
  return { t, query, userId, select, edit, draft, saving, notice, setNotice, data, member, available,
    selected, update, save }
}

export function PayrollAccess() {
  const { t, query, userId, select, edit, draft, saving, notice, setNotice, data, member, available,
    selected, update, save } = usePayrollPermissions()
  if (query.isError && query.error instanceof ApiClientError && query.error.status === 403)
    return <Section title={t('payrollRoles.title')}><p>{t('payrollRoles.help')}</p></Section>
  return <Section title={t('payrollRoles.title')}>
    {query.isError ? <FinanceReadState error={query.error} retry={query.refetch} />
      : !data ? <FinanceReadState /> : <fieldset disabled={saving} className="grid max-w-lg gap-3">
        <FormField label={t('access.person')}><Select value={userId} onChange={event => {
          select(event.target.value); edit(undefined); setNotice(undefined)
        }}><option value="">{t('access.choose')}</option>
          {data.members.map(m => <option key={m.userId} value={m.userId}>
            {m.selfAssignable ? t('payrollRoles.yourself') : m.displayName || m.userId}</option>)}
        </Select></FormField>
        {selected && <><p>{t('payrollSetup.sensitive')}</p><fieldset className="grid gap-2">
          <legend>{t('payrollRoles.title')}</legend>{PayrollRoleSchema.options.map(role =>
            <label key={role}><input type="checkbox" checked={selected.roles.includes(role)}
              disabled={!available.includes(role)} onChange={event => {
                const roles = event.target.checked ? [...selected.roles, role]
                  : selected.roles.filter(value => value !== role)
                const initialDepartments = member?.selfAssignable ? member.assignment.departmentIds : []
                const departmentIds = role === 'approver'
                  ? (event.target.checked ? initialDepartments : null) : selected.departmentIds
                update({ roles, departmentIds })
              }}/> {t('payrollRoles.' + role)}</label>)}</fieldset>
          {selected.roles.includes('approver') && !member?.selfAssignable && <fieldset
            disabled={!available.includes('approver')} className="grid gap-2"><legend>{t('payrollSetup.departments')}</legend>
            <label><input type="checkbox" checked={selected.departmentIds === null} onChange={event =>
              update({ ...selected, departmentIds: event.target.checked ? null : [] })}/> {t('payrollRoles.all')}</label>
            {selected.departmentIds !== null && data.departments.map(d => <label key={d.id}><input type="checkbox"
              checked={selected.departmentIds?.includes(d.id) ?? false} onChange={event => {
                const ids = selected.departmentIds ?? []
                update({ ...selected,
                  departmentIds: event.target.checked ? [...ids, d.id] : ids.filter(id => id !== d.id) })
              }}/> {d.name}</label>)}</fieldset>}
          <Button disabled={!draft} onClick={() => void save()} variant="primary">{t('access.save')}</Button></>}
        {notice && <p role="status">{t('access.' + notice)}</p>}
      </fieldset>}
  </Section>
}
