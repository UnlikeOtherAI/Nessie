import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingCreditBudgetListV1,
  BillingCreditBudgetV1,
  BillingCreditBudgetWriteV1,
} from '@unlikeotherai/billing-statement-protocol'

import { useProjects } from '../../../facades/projects/hooks'
import { billingKeys } from '../../../facades/billing/keys'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Input, Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'

type Form = Pick<BillingCreditBudgetWriteV1,
  'scope_type' | 'period' | 'mode' | 'limit_credits' | 'warn_threshold_percent'
  | 'degrade_model' | 'degrade_provider'> & { scope_id: string; expected_version?: number }

type HeldRun = { run_id: string; enqueued_at: string; limit_credits: string | null;
  status: 'preparing' | 'needs_reauthorization' }

const blankForm = (canManageBilling: boolean): Form => ({
  scope_type: canManageBilling ? 'team' : 'run', scope_id: '',
  period: canManageBilling ? 'monthly' : 'per_run', mode: 'enforce',
  limit_credits: '', warn_threshold_percent: 80,
  degrade_model: null, degrade_provider: null,
})

const formForBudget = (budget: BillingCreditBudgetV1): Form => ({
  scope_type: budget.scope_type,
  scope_id: budget.scope_type === 'project' || budget.scope_type === 'run'
    ? budget.scope_id : '',
  period: budget.period,
  mode: budget.mode,
  limit_credits: budget.limit_credits,
  warn_threshold_percent: budget.warn_threshold_percent,
  degrade_model: budget.degrade_model,
  degrade_provider: budget.degrade_provider,
  expected_version: budget.version,
})

const isCapped = (mode: Form['mode']): boolean =>
  mode === 'warn' || mode === 'enforce' || mode === 'degrade'

export const CreditBudgetsSection = ({ scopeKey, canManageBilling }: {
  scopeKey: string; canManageBilling: boolean
}) => {
  const { t } = useTranslation('billing')
  const api = useApiClient()
  const queryClient = useQueryClient()
  const projects = useProjects()
  const [form, setForm] = useState<Form>(() => blankForm(canManageBilling))
  const [editing, setEditing] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const [notice, setNotice] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<BillingCreditBudgetV1 | null>(null)
  const [retryingRun, setRetryingRun] = useState<string | null>(null)
  const [retryError, setRetryError] = useState(false)
  const queryKey = billingKeys.creditBudgets(scopeKey)
  const budgets = useQuery<BillingCreditBudgetListV1>({
    queryKey,
    queryFn: () => api.get('/api/billing/credit-budgets'),
    retry: false,
  })
  const heldRuns = useQuery<{ runs: HeldRun[] }>({
    queryKey: ['held-run-credit-budgets', scopeKey],
    queryFn: () => api.get('/api/billing/credit-budgets/held-runs'),
    retry: false,
  })

  useEffect(() => {
    setForm(blankForm(canManageBilling))
    setEditing(null)
    setError(false)
    setNotice(false)
    setPendingDelete(null)
    setRetryError(false)
    setRetryingRun(null)
  }, [scopeKey, canManageBilling])

  const retryRun = async (runId: string) => {
    if (retryingRun) return
    setRetryingRun(runId)
    setRetryError(false)
    try {
      await api.post(`/api/billing/credit-budgets/held-runs/${encodeURIComponent(runId)}/retry`, {})
      await queryClient.invalidateQueries({ queryKey: ['held-run-credit-budgets', scopeKey] })
    } catch {
      setRetryError(true)
    } finally {
      setRetryingRun(null)
    }
  }

  const update = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const save = async () => {
    if (saving || (isCapped(form.mode) && !form.limit_credits)) return
    setSaving(true)
    setError(false)
    setNotice(false)
    try {
      await api.put('/api/billing/credit-budgets', {
        ...form,
        scope_id: form.scope_type === 'project' || form.scope_type === 'run'
          ? form.scope_id : undefined,
        limit_credits: isCapped(form.mode) ? form.limit_credits : null,
      })
      await queryClient.invalidateQueries({ queryKey })
      setForm(blankForm(canManageBilling))
      setEditing(null)
      setNotice(true)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (budget: BillingCreditBudgetV1) => {
    if (saving) return
    setSaving(true)
    setError(false)
    setNotice(false)
    try {
      await api.delete(`/api/billing/credit-budgets/${encodeURIComponent(budget.policy_id)}`,
        { expected_version: budget.version })
      await queryClient.invalidateQueries({ queryKey })
      if (editing === budget.policy_id) setEditing(null)
      setNotice(true)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return <Section title={t('budgets.title')} description={t('budgets.intro')}>
    {budgets.isLoading ? <p role="status">{t('budgets.loading')}</p> : null}
    {budgets.isError ? <p role="alert">{t('budgets.loadError')}</p> : null}
    {budgets.data?.budgets.length === 0 ? <p>{t('budgets.empty')}</p> : null}
    {budgets.data && budgets.data.budgets.length > 0 ? (
      <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
        {budgets.data.budgets.map((budget) => <li className="flex flex-wrap items-center justify-between gap-3 py-4" key={budget.policy_id}>
          <div className="grid gap-1 text-sm">
            <p className="font-semibold">{t(`budgets.scope.${budget.scope_type}`)} · {t(`budgets.period.${budget.period}`)}</p>
            <p>{t(`budgets.mode.${budget.mode}`)}{budget.limit_credits !== null
              ? ` · ${t('budgets.limit', { amount: budget.limit_credits })}` : ''}</p>
            {budget.scope_type === 'project' || budget.scope_type === 'run'
              ? <p className="text-[color:var(--tx2)]">{budget.scope_type === 'project'
                ? projects.data?.find((project) => project.id === budget.scope_id)?.name ?? budget.scope_id
                : budget.scope_id}</p> : null}
            <p className="text-[color:var(--tx2)]">{t('budgets.spentHeld', {
              spent: budget.spent_credits, held: budget.held_credits,
            })}{budget.remaining_credits !== null
              ? ` · ${t('budgets.remaining', { amount: budget.remaining_credits })}`
              : budget.limit_credits !== null
                ? ` · ${t('budgets.unknownRemaining')}` : ''}</p>
          </div>
          <div className="flex gap-2">
            {(canManageBilling || budget.scope_type === 'run') ? <button className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => { setForm(formForBudget(budget)); setEditing(budget.policy_id); setNotice(false) }} type="button">{t('budgets.edit')}</button>
              : null}
            {canManageBilling ? <button className="admin-button admin-button-secondary admin-button-compact"
              disabled={saving} onClick={() => setPendingDelete(budget)} type="button">{t('budgets.delete')}</button>
              : null}
          </div>
        </li>)}
      </ul>
    ) : null}
    <div className="grid max-w-xl gap-4">
      <h3 className="font-semibold">{t(editing ? 'budgets.editTitle' : 'budgets.newTitle')}</h3>
      <label className="grid gap-1 text-sm">{t('budgets.scopeLabel')}
        <Select aria-label={t('budgets.scopeLabel')} disabled={editing !== null}
          value={form.scope_type} onChange={(event) => {
          const scope = event.target.value as Form['scope_type']
          setForm((current) => ({ ...current, scope_type: scope, scope_id: '',
            period: scope === 'run' ? 'per_run' : current.period === 'per_run' ? 'monthly' : current.period }))
        }}>
          {(canManageBilling ? ['organization', 'team', 'project', 'run'] as const
            : ['run'] as const).map((scope) =>
            <option key={scope} value={scope}>{t(`budgets.scope.${scope}`)}</option>)}
        </Select>
      </label>
      {form.scope_type === 'project' ? <label className="grid gap-1 text-sm">{t('budgets.projectLabel')}
        <Select aria-label={t('budgets.projectLabel')} disabled={editing !== null}
          value={form.scope_id} onChange={(event) => update('scope_id', event.target.value)}>
          <option value="">{t('budgets.selectProject')}</option>
          {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
      </label> : null}
      {form.scope_type === 'run' ? <label className="grid gap-1 text-sm">{t('budgets.runLabel')}
        <Input aria-label={t('budgets.runLabel')} disabled={editing !== null}
          value={form.scope_id} onChange={(event) => update('scope_id', event.target.value)} />
      </label> : null}
      <label className="grid gap-1 text-sm">{t('budgets.periodLabel')}
        <Select aria-label={t('budgets.periodLabel')}
          disabled={editing !== null || form.scope_type === 'run'} value={form.period}
          onChange={(event) => update('period', event.target.value as Form['period'])}>
          {(canManageBilling ? ['weekly', 'monthly', 'yearly', 'per_run'] as const
            : ['per_run'] as const).map((period) =>
            <option disabled={period === 'per_run' && form.scope_type !== 'run'}
              key={period} value={period}>{t(`budgets.period.${period}`)}</option>)}
        </Select>
      </label>
      <label className="grid gap-1 text-sm">{t('budgets.modeLabel')}
        <Select aria-label={t('budgets.modeLabel')} value={form.mode}
          onChange={(event) => update('mode', event.target.value as Form['mode'])}>
          {(canManageBilling ? ['off', 'warn', 'enforce', 'degrade', 'unlimited'] as const
            : ['enforce'] as const).map((mode) =>
            <option key={mode} value={mode}>{t(`budgets.mode.${mode}`)}</option>)}
        </Select>
      </label>
      {isCapped(form.mode) ? <>
        <label className="grid gap-1 text-sm">{t('budgets.limitLabel')}
          <Input aria-label={t('budgets.limitLabel')} inputMode="decimal" required
            value={form.limit_credits ?? ''}
            onChange={(event) => update('limit_credits', event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">{t('budgets.warnLabel')}
          <Input aria-label={t('budgets.warnLabel')} max={100} min={0} type="number"
            value={form.warn_threshold_percent}
            onChange={(event) => update('warn_threshold_percent', Number(event.target.value))} />
        </label>
      </> : null}
      {form.mode === 'degrade' ? <>
        <label className="grid gap-1 text-sm">{t('budgets.degradeProvider')}
          <Input value={form.degrade_provider ?? ''} onChange={(event) => update('degrade_provider', event.target.value || null)} />
        </label>
        <label className="grid gap-1 text-sm">{t('budgets.degradeModel')}
          <Input value={form.degrade_model ?? ''} onChange={(event) => update('degrade_model', event.target.value || null)} />
        </label>
      </> : null}
      <div className="flex flex-wrap gap-2">
        <button className="admin-button" disabled={saving || (isCapped(form.mode) && !form.limit_credits)}
          onClick={() => { void save() }} type="button">{saving ? t('budgets.saving') : t('budgets.save')}</button>
        {editing ? <button className="admin-button admin-button-secondary" onClick={() => {
          setForm(blankForm(canManageBilling)); setEditing(null)
        }} type="button">{t('budgets.cancel')}</button> : null}
      </div>
      {error ? <p role="alert">{t('budgets.saveError')}</p> : null}
      {notice ? <p role="status">{t('budgets.saved')}</p> : null}
    </div>
    <div className="grid gap-3 border-t border-[color:var(--bd)] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('budgets.heldRunsTitle')}</h3>
        <button className="admin-button admin-button-secondary admin-button-compact"
          onClick={() => { void heldRuns.refetch() }} type="button">{t('budgets.refreshHeldRuns')}</button>
      </div>
      <p className="text-sm text-[color:var(--tx2)]">{t('budgets.heldRunsIntro')}</p>
      {heldRuns.isLoading ? <p role="status">{t('budgets.heldRunsLoading')}</p> : null}
      {heldRuns.isError ? <p role="alert">{t('budgets.heldRunsError')}</p> : null}
      {heldRuns.data?.runs.length === 0 ? <p>{t('budgets.heldRunsEmpty')}</p> : null}
      {heldRuns.data?.runs.map((run) => <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--bd)] py-2" key={run.run_id}>
        <div className="text-sm">
          <p className="font-semibold">{t('budgets.heldRun', { id: run.run_id })}</p>
          <p className="text-[color:var(--tx2)]">{t('budgets.heldRunLimit', { amount: run.limit_credits ?? '—' })} · {t(`budgets.heldRunStatus.${run.status}`)}</p>
        </div>
        {run.status === 'needs_reauthorization' ? <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={retryingRun !== null} onClick={() => { void retryRun(run.run_id) }}
          type="button">{t('budgets.reauthorizeHeldRun')}</button> : null}
      </div>)}
      {retryError ? <p role="alert">{t('budgets.heldRunRetryError')}</p> : null}
    </div>
    <ConfirmDialog
      body={pendingDelete ? t('budgets.deleteBody') : undefined}
      confirmLabel={t('budgets.delete')}
      destructive
      onCancel={() => setPendingDelete(null)}
      onConfirm={() => { if (pendingDelete) void remove(pendingDelete).finally(() => setPendingDelete(null)) }}
      open={pendingDelete !== null}
      pending={saving}
      title={t('budgets.deleteTitle')}
    />
  </Section>
}
