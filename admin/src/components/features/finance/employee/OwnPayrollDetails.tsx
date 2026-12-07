import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { OwnPayrollDetailsSchema, PayrollDetailRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { payrollError } from '../../../../facades/finance-payroll/api'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Skeleton } from '../../../primitives/Skeleton'
import { Textarea } from '../../../shared/FormControls'
import { FinanceInput } from '../FinanceDateInput'
import { FormField } from '../../../shared/FormField'
import { KeyValueList } from '../../../shared/KeyValueList'
import { Section } from '../../../shared/PageBody'
import { Money, useDateLabel } from '../payroll/shared'
import { PayrollIdentityConfirmation } from './PayrollIdentityConfirmation'
import { DetailRequestTable } from './PayrollDetailRequests'

const detailsApi = '/api/finance/me/details'
type Employment = z.infer<typeof OwnPayrollDetailsSchema>['employments'][number]
type Category = z.infer<typeof PayrollDetailRequestSchema>['category']
const categories = ['name', 'tax', 'other'] as const

export function useOwnPayrollDetails(enabled: boolean) {
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  return useFinancePageRead(['employeePayrollDetails'], async () => {
    const result = await api.get(detailsApi, OwnPayrollDetailsSchema)
    if (result.organizationId !== scope.organizationId || result.teamId !== scope.teamId) throw new Error('scope')
    return result
  }, enabled, 'keep-current', 'employee')
}

export function OwnPayrollDetails({ query }: { query: ReturnType<typeof useOwnPayrollDetails> }) {
  const { t } = useTranslation('financePayroll')
  const until = Date.parse(query.data?.verifiedUntil ?? '')
  const [, expire] = useState(0)
  useEffect(() => {
    if (until > Date.now()) {
      const timer = window.setTimeout(() => expire(current => current + 1), until - Date.now() + 1)
      return () => window.clearTimeout(timer)
    }
  }, [until])
  if (query.isError) return <div role="alert">
    <p>{t('unavailable')}</p>
    <button className="admin-button admin-button-secondary" onClick={query.refetch}>{t('retry')}</button>
  </div>
  if (!query.data) return <Skeleton variant="list" />
  if (!query.data.available) return null
  if (!(until > Date.now())) return <PayrollIdentityConfirmation canUse={query.canUse} onVerified={query.refetch} />
  return <>{query.data.employments.map(employment => <EmploymentDetails key={employment.id} employment={employment}
    canUse={() => query.canUse() && until > Date.now()} refresh={query.refetch} />)}</>
}

function EmploymentDetails({ employment, canUse, refresh }: {
  employment: Employment; canUse: () => boolean; refresh: () => void
}) {
  const { t } = useTranslation('financePayroll')
  const { t: policy } = useTranslation('payrollPolicy')
  const date = useDateLabel()
  const { term, requests, employer, employeeNumber } = employment
  const available = categories.filter(category =>
    !requests.some(request => request.category === category && !request.decision))
  const [requesting, setRequesting] = useState(false)
  return <Section title={employer ?? t('personNumber', { number: employeeNumber })}
    actions={!requesting && available.length > 0 &&
      <button className="admin-button admin-button-primary" onClick={() => setRequesting(true)}>{t('details.request')}</button>}>
    <KeyValueList items={[
      { label: t('payNumber'), value: employeeNumber },
      ...(employment.payslipName ? [{ label: t('details.category.name'), value: employment.payslipName }] : []),
      ...(term ? [
        { label: t('from'), value: date(term.effectiveOn) },
        { label: t('jobTitle'), value: term.jobTitle },
        { label: t('department'), value: term.departmentName ?? t('unassigned') },
        { label: t('basePay'), value: <Money amount={term.basePay} currency={term.currency} /> },
        { label: t('frequency'), value: t(term.frequency) },
        { label: t('country'), value: term.country },
      ] : []),
    ]} />
    {!term && <p>{t('needsTerms')}</p>}
    {term && employment.tax.length > 0 && <Section title={t('details.tax')}>
      <KeyValueList items={employment.tax.map(fact => {
        const key = `fields.${term.country}.${fact.key}`
        const fallback = typeof fact.value === 'boolean' ? t(fact.value ? 'details.yes' : 'details.no') : String(fact.value)
        const value = policy(`${key}.choices.v${String(fact.value).replaceAll('.', '_')}`, { defaultValue: fallback })
        return { label: policy(`${key}.label`, { defaultValue: fact.label }),
          value: <span>{value} · {date(fact.effectiveOn)}</span> }
      })} />
    </Section>}
    {requesting && available.length > 0 && <RequestForm employmentId={employment.id} categories={available}
      canUse={canUse} refresh={refresh} close={() => setRequesting(false)} />}
    {requests.length > 0 && <Section title={t('details.requests')}>
      <DetailRequestTable rows={requests} review={requests.some(row => !row.decision) ? row => row.decision ? null :
        <WithdrawRequest employeeId={employment.id} requestId={row.id}
          canUse={canUse} refresh={refresh} /> : undefined} />
    </Section>}
  </Section>
}

function RequestForm({ employmentId, categories: available, canUse, close, refresh }: {
  employmentId: string; categories: Category[]; canUse: () => boolean; close: () => void; refresh: () => void
}) {
  const { t } = useTranslation('financePayroll')
  const api = useApiClient()
  const [category, setCategory] = useState<Category | ''>('')
  const [correction, setCorrection] = useState('')
  const [effectiveOn, setEffectiveOn] = useState('')
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (busy || !canUse()) return
    const parsed = PayrollDetailRequestSchema.safeParse({ key, employeeId: employmentId, category, correction,
      effectiveOn: effectiveOn || undefined })
    if (!parsed.success) {
      setError('invalid')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api.post(detailsApi + '/requests', parsed.data)
      close()
      refresh()
    } catch (failure) {
      const message = payrollError(failure)
      if (message === 'changed' || message === 'denied') refresh()
      else setError(message)
    } finally { setBusy(false) }
  }
  return <form className="grid max-w-xl justify-items-start gap-3" onSubmit={event => { event.preventDefault(); void submit() }}>
    <FormField label={t('details.whatChanged')}>
      <select className="admin-input" value={category} required disabled={busy} onChange={event => {
        setCategory(event.currentTarget.value as Category | '')
        setKey(crypto.randomUUID())
      }}>
        <option value="">{t('choose')}</option>
        {available.map(value => <option key={value} value={value}>{t('details.category.' + value)}</option>)}
      </select>
    </FormField>
    <FormField label={t('details.correction')}>
      <Textarea required maxLength={500} value={correction} disabled={busy} onChange={event => {
        setCorrection(event.currentTarget.value)
        setKey(crypto.randomUUID())
      }} />
    </FormField>
    <FormField label={t('details.effectiveOptional')}>
      <FinanceInput type="date" value={effectiveOn} disabled={busy} onChange={event => {
        setEffectiveOn(event.currentTarget.value)
        setKey(crypto.randomUUID())
      }} />
    </FormField>
    <p>{t('details.requestHelp')}</p>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={!category || !correction.trim() || busy}>{t('details.send')}</button>
      <button type="button" className="admin-button admin-button-secondary" disabled={busy} onClick={close}>{t('cancel')}</button>
    </div>
    {error && <p role="alert">{t(error)}</p>}
  </form>
}


function WithdrawRequest({ employeeId, requestId, canUse, refresh }: {
  employeeId: string; requestId: string; canUse: () => boolean; refresh: () => void
}) {
  const { t } = useTranslation('financePayroll')
  const api = useApiClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const withdraw = async () => {
    if (busy || !canUse()) return
    setBusy(true)
    try {
      await api.post(detailsApi + '/requests/' + employeeId + '/' + requestId + '/withdraw', {})
      refresh()
    } catch (failure) {
      const message = payrollError(failure)
      if (['changed', 'notFound', 'denied'].includes(message)) refresh()
      else setError(message)
    } finally { setBusy(false) }
  }
  return <div>
    <button className="admin-button admin-button-secondary" disabled={busy}
      onClick={() => { void withdraw() }}>{t('details.withdraw')}</button>
    {error && <p role="alert">{t(error)}</p>}
  </div>
}
