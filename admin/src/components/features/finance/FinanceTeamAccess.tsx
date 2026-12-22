import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashRoleSchema } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useFinancePageAdmission } from '../../../facades/finance-page-read'
import { useFinanceTeamAccess } from '../../../facades/finance-settings-access'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../lib/team-content-context'
import { financeSettingsPath } from '../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { FinanceReadState } from './FinanceReadState'

export function FinanceAccessDoorway() {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  return <button type="button" className="admin-button admin-button-secondary min-h-11"
    onClick={() => void open(financeSettingsPath('access'))}>{t('access.title')}</button>
}

export function useFinancePermissions() {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const { teamId } = useFinancePageAdmission()
  const query = useFinanceTeamAccess()
  const [userId, setUserId] = useState('')
  const [choice, setChoice] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'failed'>()
  const data = query.canUse() ? query.data : undefined
  const person = data?.members.find(member => member.userId === userId)
  const role = choice ?? person?.role ?? ''
  async function save() {
    if (!data || !query.canUse() || !person || saving) return
    setSaving(true)
    setNotice(undefined)
    try {
      await runInAdmittedTeamContent(readTeamContentContext(), () => api.put('/api/v1/finance/access', {
        teamId, userId, previous: person.role, role: role ? FinanceCashRoleSchema.parse(role) : null,
      }))
      setNotice('saved')
    } catch { setNotice('failed') }
    finally { setSaving(false); setChoice(undefined); query.refetch() }
  }
  return { t, data, query, person, userId, setUserId, role, setChoice, notice, setNotice, saving, save }
}

export function FinanceTeamAccess() {
  const { t, data, query, person, userId, setUserId, role, setChoice, notice, setNotice, saving, save } =
    useFinancePermissions()
  return <section className="grid max-w-lg justify-items-start gap-4" data-nessie-private>
    <p>{t('access.about')}</p>
    {query.isError ? <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>
      {t('cash.retry')}</button> : !data ? <FinanceReadState /> : data.roles.length > 0 && <>
      <FormField label={t('access.person')}><Select value={userId} disabled={saving}
        onChange={event => { setUserId(event.target.value); setChoice(undefined); setNotice(undefined) }}>
        <option value="">{t('access.choose')}</option>
        {data.members.map(member => <option key={member.userId} value={member.userId}>
          {member.displayName || member.userId}</option>)}
      </Select></FormField>
      {person && <><FormField label={t('access.role')}><Select value={role}
        disabled={saving || Boolean(person.role && !data.roles.includes(person.role))}
        onChange={event => { setChoice(event.target.value); setNotice(undefined) }}>
        <option value="">{t('access.none')}</option>
        {FinanceCashRoleSchema.options.filter(value => value === person.role || data.roles.includes(value)).map(value =>
          <option value={value} key={value}>{t('access.' + value)}</option>)}
      </Select></FormField>
      <p>{t('access.scope')}</p>
      <button className="admin-button admin-button-primary min-h-11" type="button" onClick={() => void save()}
        disabled={saving || role === (person.role ?? '')}>{t('access.save')}</button></>}
    </>}
    {notice && <p role="status">{t('access.' + notice)}</p>}
  </section>
}
