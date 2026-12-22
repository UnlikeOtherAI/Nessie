import { ApiClientError } from '@nessie/client-core'
import { FinanceCashRoleSchema } from '@nessie/schemas/finance-cash'
import { PayrollRoleSchema } from '@nessie/schemas/finance-payroll-setup'
import { useFinancePermissions } from '../../../components/features/finance/FinanceTeamAccess'
import { usePayrollPermissions } from '../../../components/features/finance/payroll-setup/PayrollAccess'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick } from './AdminFields'
import { useFinanceReadState } from './FinanceFields'

export function FinanceAccess(frame: AccountFrame) {
  const { t, data, query, person, userId, setUserId, role, setChoice, notice, setNotice,
    saving, save } = useFinancePermissions()
  const state = useFinanceReadState()
  const payroll = usePayrollItems()
  const items: AdminItem[] = [...frame.items, { id: 'about', kind: 'notice', label: t('access.about') }]
  if (!data) items.push(...state(query))
  else if (data.roles.length) {
    if (!saving) items.push(pick('person', t('access.person'), userId, [{ value: '', label: t('access.choose') },
      ...data.members.map(m => ({ value: m.userId, label: m.displayName || m.userId }))],
    next => { setUserId(next); setChoice(undefined); setNotice(undefined) }))
    if (person) {
      const editable = !person.role || data.roles.includes(person.role)
      if (editable && !saving) items.push(pick('finance-role', t('access.role'), role,
        [{ value: '', label: t('access.none') }, ...FinanceCashRoleSchema.options.filter(value =>
          data.roles.includes(value)).map(value => ({ value, label: t('access.' + value) }))],
        next => { setChoice(next); setNotice(undefined) }))
      else items.push({ id: 'current', kind: 'row', label: t('access.role'), detail: t('access.' + (role || 'none')) })
      items.push({ id: 'scope', kind: 'notice', label: t('access.scope') })
      if (editable) items.push({ id: 'save', kind: 'button', primary: true, label: t('access.save'),
        disabled: saving || role === (person.role ?? '') || !!role && !data.roles.some(value => value === role),
        run: () => void save() })
    }
  }
  if (notice) items.push({ id: 'notice', kind: 'notice', label: t('access.' + notice),
    tone: notice === 'saved' ? 'success' : 'danger' })
  return <AdminContent {...frame} items={[...items, ...payroll]} />
}

function usePayrollItems() {
  const { t, query, userId, select, edit, draft, saving, notice, setNotice, data, member, available,
    selected, update, save } = usePayrollPermissions()
  const state = useFinanceReadState()
  const items: AdminItem[] = [{ id: 'payroll', kind: 'row', label: t('payrollRoles.title') }]
  if (query.isError && query.error instanceof ApiClientError && query.error.status === 403) {
    items.push({ id: 'payroll-help', kind: 'notice', label: t('payrollRoles.help') })
    return items
  }
  if (!data) return [...items, ...state(query, 'payroll-')]
  if (!saving) items.push(pick('payroll-person', t('access.person'), userId,
    [{ value: '', label: t('access.choose') }, ...data.members.map(m => ({
      value: m.userId, label: m.selfAssignable ? t('payrollRoles.yourself') : m.displayName || m.userId,
    }))], next => { select(next); edit(undefined); setNotice(undefined) }))
  if (selected && member) {
    items.push({ id: 'sensitive', kind: 'notice', tone: 'warning', label: t('payrollSetup.sensitive') })
    for (const role of PayrollRoleSchema.options) {
      const checked = selected.roles.includes(role)
      items.push({ id: 'role-' + role, kind: 'switchRow', label: t('payrollRoles.' + role), checked,
        run: saving || !available.includes(role) ? undefined : () => {
          const roles = checked ? selected.roles.filter(value => value !== role) : [...selected.roles, role]
          const initial = member.selfAssignable ? member.assignment.departmentIds : []
          update({ roles, departmentIds: role === 'approver' ? (checked ? null : initial) : selected.departmentIds })
        } })
    }
    if (selected.roles.includes('approver') && !member.selfAssignable) {
      const editable = !saving && available.includes('approver')
      const ids = selected.departmentIds
      items.push({ id: 'departments', kind: 'row', label: t('payrollSetup.departments') },
        { id: 'all-departments', kind: 'switchRow', label: t('payrollRoles.all'), checked: ids === null,
          run: editable ? () => update({ ...selected, departmentIds: ids === null ? [] : null }) : undefined })
      if (ids) for (const dept of data.departments) {
        const checked = ids.includes(dept.id)
        items.push({ id: 'department-' + dept.id, kind: 'switchRow', label: dept.name, checked,
          run: editable ? () => update({ ...selected,
            departmentIds: checked ? ids.filter(id => id !== dept.id) : [...ids, dept.id] }) : undefined })
      }
    }
    items.push({ id: 'save-payroll', kind: 'button', label: t('access.save'), primary: true,
      disabled: saving || !draft, run: () => void save() })
  }
  if (notice) items.push({ id: 'payroll-result', kind: 'notice', label: t('access.' + notice),
    tone: notice === 'saved' ? 'success' : 'danger' })
  return items
}
