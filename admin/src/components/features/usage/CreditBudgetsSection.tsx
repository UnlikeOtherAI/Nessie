import { Skeleton } from '../../primitives/Skeleton'
import { ApiClientError } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type {
  BillingCreditBudgetListV1,
  BillingCreditBudgetV1,
  BillingCreditBudgetWriteV1,
} from '@unlikeotherai/billing-statement-protocol'

import { useProjects } from '../../../facades/projects/hooks'
import { billingKeys } from '../../../facades/billing/keys'
import { useAutosave } from '../../../hooks/useAutosave'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'

type Form = Pick<BillingCreditBudgetWriteV1,
  'scope_type' | 'period' | 'mode' | 'limit_credits' | 'warn_threshold_percent'
  | 'degrade_model' | 'degrade_provider'> & { scope_id: string; expected_version?: number }

type HeldRun = { run_id: string; enqueued_at: string; limit_credits: string | null;
  status: 'preparing' | 'needs_reauthorization'; conversation: {
    channel_id: string; thread_id: string; title: string | null
  } | null }

/** One budget's rule and cap as the row shows them while they are being changed. */
type BudgetEdit = Pick<Form, 'limit_credits' | 'mode'>

/**
 * One write of the section's queue. Keyed so later changes merge into the
 * next request without losing earlier ones: `add`, `edit:<policy>` and
 * `delete:<policy>`.
 */
type BudgetWrite =
  | { kind: 'add'; form: Form }
  | { kind: 'delete'; budget: BillingCreditBudgetV1 }
  | { edit: BudgetEdit; kind: 'edit'; policyId: string }

const blankForm = (canManageBilling: boolean): Form => ({
  scope_type: canManageBilling ? 'team' : 'run', scope_id: '',
  period: canManageBilling ? 'monthly' : 'per_run', mode: 'enforce',
  limit_credits: '', warn_threshold_percent: 100,
  degrade_model: null, degrade_provider: null,
})

const isCapped = (mode: Form['mode']): boolean => mode === 'enforce'
/** A rule the row offers as a choice; the two older ones are only shown, then replaced. */
const legacy = (mode: Form['mode']): boolean => mode === 'warn' || mode === 'degrade'

/** The whole budget as the route takes it, with this edit and the version last read. */
const budgetBody = (budget: BillingCreditBudgetV1, edit: BudgetEdit): Form => ({
  scope_type: budget.scope_type,
  scope_id: budget.scope_type === 'project' || budget.scope_type === 'run' ? budget.scope_id : '',
  period: budget.period,
  mode: edit.mode,
  limit_credits: isCapped(edit.mode) ? edit.limit_credits : null,
  warn_threshold_percent: 100,
  degrade_model: null,
  degrade_provider: null,
  expected_version: budget.version,
})

const conflict = (error: unknown): boolean => error instanceof ApiClientError && error.status === 409

/**
 * Credit budgets. A budget saves as it changes (docs/standards/design-system.md
 * → "Settings save as they change"): its rule when one is chosen, its cap
 * when the field is left. Each write carries the version last read, so a
 * budget somebody else changed meanwhile is refused, read again, and the line
 * says so. A new budget does not exist until **Add budget**; a deletion keeps
 * its confirmation.
 */
export const CreditBudgetsSection = ({ scopeKey, canManageBilling }: {
  scopeKey: string; canManageBilling: boolean
}) => {
  const { t } = useTranslation('billing')
  const { t: commonT } = useTranslation('common')
  const api = useApiClient()
  const queryClient = useQueryClient()
  const projects = useProjects()
  const [form, setForm] = useState<Form>(() => blankForm(canManageBilling))
  // What a row shows while its change is on its way; the stored budget takes over once it lands.
  const [edits, setEdits] = useState<Record<string, BudgetEdit>>({})
  const [refusal, setRefusal] = useState<'conflict' | 'failed' | null>(null)
  const [limitError, setLimitError] = useState(false)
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
    queryKey: billingKeys.heldRunCreditBudgets(scopeKey),
    queryFn: () => api.get('/api/billing/credit-budgets/held-runs'),
    retry: false,
  })

  useEffect(() => {
    setForm(blankForm(canManageBilling))
    setEdits({})
    setRefusal(null)
    setLimitError(false)
    setPendingDelete(null)
    setRetryError(false)
    setRetryingRun(null)
  }, [scopeKey, canManageBilling])

  const autosave = useAutosave<Record<string, BudgetWrite>>(async (patch) => {
    for (const write of Object.values(patch)) {
      if (write.kind === 'delete') {
        await api.delete(`/api/billing/credit-budgets/${encodeURIComponent(write.budget.policy_id)}`,
          { expected_version: write.budget.version })
        await queryClient.invalidateQueries({ queryKey })
        continue
      }
      // The version is read when the write goes, so a second change follows the first one's answer.
      const latest = queryClient.getQueryData<BillingCreditBudgetListV1>(queryKey)
      const body = write.kind === 'add' ? write.form : (() => {
        const budget = latest?.budgets.find((row) => row.policy_id === write.policyId)
        return budget ? budgetBody(budget, write.edit) : null
      })()
      if (!body) continue
      const list = await api.put<BillingCreditBudgetListV1>('/api/billing/credit-budgets', {
        ...body,
        scope_id: body.scope_type === 'project' || body.scope_type === 'run' ? body.scope_id : undefined,
        limit_credits: isCapped(body.mode) ? body.limit_credits : null,
      })
      queryClient.setQueryData(queryKey, list)
      if (write.kind === 'add') setForm(blankForm(canManageBilling))
      else {
        const sent = write.policyId
        setEdits((current) => Object.fromEntries(Object.entries(current).filter(([policyId]) => policyId !== sent)))
      }
    }
  }, (patch, error) => {
    setRefusal(conflict(error) ? 'conflict' : 'failed')
    // Refused: each row goes back to what is stored, read again after a conflict.
    setEdits((current) => Object.fromEntries(Object.entries(current)
      .filter(([policyId]) => !(`edit:${policyId}` in patch))))
    void queryClient.invalidateQueries({ queryKey })
  })
  const write = (key: string, next: BudgetWrite) => {
    setRefusal(null)
    autosave.save({ [key]: next })
  }

  const editOf = (budget: BillingCreditBudgetV1): BudgetEdit => edits[budget.policy_id]
    ?? { limit_credits: budget.limit_credits, mode: budget.mode }
  /** A row's change shown at once and, when it stands, sent; a capped rule waits for its cap. */
  const change = (budget: BillingCreditBudgetV1, next: Partial<BudgetEdit>, send: boolean) => {
    const edit = { ...editOf(budget), ...next }
    setEdits((current) => ({ ...current, [budget.policy_id]: edit }))
    if (!send || legacy(edit.mode) || (isCapped(edit.mode) && !edit.limit_credits?.trim())) return
    if (edit.mode === budget.mode && (edit.limit_credits ?? '') === (budget.limit_credits ?? '')) return
    write(`edit:${budget.policy_id}`, { edit, kind: 'edit', policyId: budget.policy_id })
  }

  const retryRun = async (runId: string) => {
    if (retryingRun) return
    setRetryingRun(runId)
    setRetryError(false)
    try {
      await api.post(`/api/billing/credit-budgets/held-runs/${encodeURIComponent(runId)}/retry`, {})
      await queryClient.invalidateQueries({ queryKey: billingKeys.heldRunCreditBudgets(scopeKey) })
    } catch {
      setRetryError(true)
    } finally {
      setRetryingRun(null)
    }
  }

  const update = <K extends keyof Form>(key: K, value: Form[K]) => {
    setLimitError(false)
    setForm((current) => ({ ...current, [key]: value }))
  }
  const modes = (canManageBilling ? ['off', 'enforce', 'unlimited'] as const : ['enforce'] as const)

  return <Section title={t('budgets.title')} description={t('budgets.intro')}>
    {budgets.isLoading ? <Skeleton label={t('budgets.loading')} variant="list" /> : null}
    {budgets.isError ? <p role="alert">{t('budgets.loadError')}</p> : null}
    {budgets.data?.budgets.length === 0 ? <p>{t('budgets.empty')}</p> : null}
    {budgets.data && budgets.data.budgets.length > 0 ? (
      <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
        {budgets.data.budgets.map((budget) => {
          const name = `${t(`budgets.scope.${budget.scope_type}`)} · ${t(`budgets.period.${budget.period}`)}`
          const editable = canManageBilling || budget.scope_type === 'run'
          const edit = editOf(budget)
          return <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={budget.policy_id}>
            <div className="grid gap-1 text-sm">
              <p className="font-semibold">{name}</p>
              {editable ? null : <p>{t(`budgets.mode.${budget.mode}`)}{budget.mode !== 'warn' && budget.limit_credits !== null
                ? ` · ${t('budgets.limit', { amount: budget.limit_credits })}` : ''}</p>}
              {budget.scope_type === 'project' || budget.scope_type === 'run'
                ? <p className="text-[color:var(--tx2)]">{budget.scope_type === 'project'
                  ? projects.data?.find((project) => project.id === budget.scope_id)?.name ?? budget.scope_id
                  : budget.scope_id}</p> : null}
              <p className="text-[color:var(--tx2)]">{t('budgets.spentHeld', {
                spent: budget.spent_credits, held: budget.held_credits,
              })}{budget.mode !== 'warn' && budget.remaining_credits !== null
                ? ` · ${t('budgets.remaining', { amount: budget.remaining_credits })}`
                : budget.mode !== 'warn' && budget.limit_credits !== null
                  ? ` · ${t('budgets.unknownRemaining')}` : ''}</p>
              {editable && legacy(edit.mode) ? <p className="text-[color:var(--tx2)]">{t('budgets.legacyHint')}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {editable ? <>
                <Select aria-label={t('budgets.modeFor', { budget: name })} className="w-auto" size="compact"
                  value={edit.mode} onChange={(event) => change(budget, {
                    limit_credits: edit.limit_credits ?? budget.limit_credits ?? '',
                    mode: event.target.value as Form['mode'],
                  }, true)}>
                  {legacy(edit.mode) ? <option disabled value={edit.mode}>{t(`budgets.mode.${edit.mode}`)}</option> : null}
                  {modes.map((mode) => <option key={mode} value={mode}>{t(`budgets.mode.${mode}`)}</option>)}
                </Select>
                {isCapped(edit.mode) ? <Input aria-label={t('budgets.limitFor', { budget: name })}
                  aria-invalid={!edit.limit_credits?.trim() || undefined} className="w-32" inputMode="decimal"
                  onBlur={() => change(budget, {}, true)}
                  onChange={(event) => change(budget, { limit_credits: event.target.value }, false)}
                  onKeyDown={(event) => { if (event.key === 'Enter') change(budget, {}, true) }}
                  placeholder={t('budgets.limitLabel')} size="compact" value={edit.limit_credits ?? ''} /> : null}
              </> : null}
              {canManageBilling ? <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setPendingDelete(budget)} type="button">{t('budgets.delete')}</button>
                : null}
            </div>
          </li>
        })}
      </ul>
    ) : null}
    <SaveStatus
      error={refusal === 'conflict' ? commonT('autosave.conflict') : refusal ? t('budgets.saveError') : null}
      {...(refusal === 'conflict' ? {} : { onRetry: autosave.retry })}
      state={autosave.state}
    />
    <div className="grid max-w-xl gap-4">
      <h3 className="font-semibold">{t('budgets.newTitle')}</h3>
      <label className="grid gap-1 text-sm">{t('budgets.scopeLabel')}
        <Select aria-label={t('budgets.scopeLabel')}
          value={form.scope_type} onChange={(event) => {
          const scope = event.target.value as Form['scope_type']
          setLimitError(false)
          setForm((current) => ({ ...current, scope_type: scope, scope_id: '',
            period: scope === 'run' ? 'per_run' : current.period === 'per_run' ? 'monthly' : current.period }))
        }}>
          {(canManageBilling ? ['organization', 'team', 'project', 'run'] as const
            : ['run'] as const).map((scope) =>
            <option key={scope} value={scope}>{t(`budgets.scope.${scope}`)}</option>)}
        </Select>
      </label>
      {form.scope_type === 'project' ? <label className="grid gap-1 text-sm">{t('budgets.projectLabel')}
        <Select aria-label={t('budgets.projectLabel')}
          value={form.scope_id} onChange={(event) => update('scope_id', event.target.value)}>
          <option value="">{t('budgets.selectProject')}</option>
          {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
      </label> : null}
      {form.scope_type === 'run' ? <label className="grid gap-1 text-sm">{t('budgets.runLabel')}
        <Input aria-label={t('budgets.runLabel')}
          value={form.scope_id} onChange={(event) => update('scope_id', event.target.value)} />
      </label> : null}
      <label className="grid gap-1 text-sm">{t('budgets.periodLabel')}
        <Select aria-label={t('budgets.periodLabel')}
          disabled={form.scope_type === 'run'} value={form.period}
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
          {modes.map((mode) => <option key={mode} value={mode}>{t(`budgets.mode.${mode}`)}</option>)}
        </Select>
      </label>
      {isCapped(form.mode) ? <FormField error={limitError ? t('budgets.limitRequired') : undefined}
        label={t('budgets.limitLabel')} required>
        <Input inputMode="decimal" value={form.limit_credits ?? ''}
          onChange={(event) => update('limit_credits', event.target.value)} />
      </FormField> : null}
      <button className="admin-button w-fit" onClick={() => {
        if (isCapped(form.mode) && !form.limit_credits?.trim()) {
          setLimitError(true)
          return
        }
        write('add', { form, kind: 'add' })
      }} type="button">{t('budgets.add')}</button>
    </div>
    <div className="grid gap-3 border-t border-[color:var(--bd)] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('budgets.heldRunsTitle')}</h3>
        <button className="admin-button admin-button-secondary admin-button-compact"
          onClick={() => { void heldRuns.refetch() }} type="button">{t('budgets.refreshHeldRuns')}</button>
      </div>
      <p className="text-sm text-[color:var(--tx2)]">{t('budgets.heldRunsIntro')}</p>
      {heldRuns.isLoading ? <Skeleton label={t('budgets.heldRunsLoading')} variant="list" /> : null}
      {heldRuns.isError ? <p role="alert">{t('budgets.heldRunsError')}</p> : null}
      {heldRuns.data?.runs.length === 0 ? <p>{t('budgets.heldRunsEmpty')}</p> : null}
      {heldRuns.data?.runs.map((run) => <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--bd)] py-2" key={run.run_id}>
        <div className="text-sm">
          <p className="font-semibold">{run.conversation?.title || t('budgets.heldRun', { id: run.run_id })}</p>
          <p className="text-[color:var(--tx2)]">{t('budgets.heldRunLimit', { amount: run.limit_credits ?? '—' })} · {t(`budgets.heldRunStatus.${run.status}`)}</p>
          {run.conversation ? <Link className="text-[color:var(--lnk)] underline" to={`/channels/${encodeURIComponent(run.conversation.channel_id)}/threads/${encodeURIComponent(run.conversation.thread_id)}`}>{t('budgets.openConversation')}</Link> : null}
        </div>
        {run.status === 'needs_reauthorization' && run.conversation ? <button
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
      onConfirm={() => {
        if (pendingDelete) write(`delete:${pendingDelete.policy_id}`, { budget: pendingDelete, kind: 'delete' })
        setPendingDelete(null)
      }}
      open={pendingDelete !== null}
      title={t('budgets.deleteTitle')}
    />
  </Section>
}
