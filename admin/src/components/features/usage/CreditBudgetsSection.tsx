import { Skeleton } from '../../primitives/Skeleton'
import { ApiClientError } from '@nessie/client-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingCreditBudgetListV1,
  BillingCreditBudgetV1,
} from '@unlikeotherai/billing-statement-protocol'

import { useProjects } from '../../../facades/projects/hooks'
import { billingKeys } from '../../../facades/billing/keys'
import { useAutosave } from '../../../hooks/useAutosave'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'

type Mode = BillingCreditBudgetV1['mode']
/** The rules Nessie writes. Neither stops paid work (docs/standards/customer-billing.md). */
type Rule = 'off' | 'unlimited'
const RULES: readonly Rule[] = ['off', 'unlimited']

/** An older budget: it may stop paid work at its cap, so it is shown, then replaced or deleted. */
const older = (mode: Mode): boolean => !(RULES as readonly string[]).includes(mode)

/**
 * One write of the section's queue, keyed `rule:<policy>` or `delete:<policy>`
 * so a later choice for the same budget replaces an earlier one.
 */
type BudgetWrite =
  | { kind: 'delete'; budget: BillingCreditBudgetV1 }
  | { kind: 'rule'; policyId: string; rule: Rule }

const conflict = (error: unknown): boolean => error instanceof ApiClientError && error.status === 409

/**
 * Credit budgets UnlikeOtherAI holds for this team. Nessie never stops paid
 * work at a credit cap, so it creates none: this section shows what each
 * budget's scope has spent and lets a billing manager replace an older budget
 * that stops paid work at its cap, or delete it. A rule saves when it is
 * chosen (docs/standards/design-system.md → "Settings save as they change"),
 * carrying the version last read, so a budget somebody else changed meanwhile
 * is refused, read again, and the line says so. A deletion keeps its
 * confirmation.
 */
export const CreditBudgetsSection = ({ scopeKey, canManageBilling }: {
  scopeKey: string; canManageBilling: boolean
}) => {
  const { t } = useTranslation('billing')
  const { t: commonT } = useTranslation('common')
  const api = useApiClient()
  const queryClient = useQueryClient()
  const projects = useProjects()
  // The rule a row shows while its change is on its way; the stored budget takes over once it lands.
  const [chosen, setChosen] = useState<Record<string, Rule>>({})
  const [refusal, setRefusal] = useState<'conflict' | 'failed' | null>(null)
  const [pendingDelete, setPendingDelete] = useState<BillingCreditBudgetV1 | null>(null)
  const queryKey = billingKeys.creditBudgets(scopeKey)
  const budgets = useQuery<BillingCreditBudgetListV1>({
    queryKey,
    queryFn: () => api.get('/api/v1/billing-platform/billing/credit-budgets'),
    retry: false,
  })

  useEffect(() => {
    setChosen({})
    setRefusal(null)
    setPendingDelete(null)
  }, [scopeKey, canManageBilling])

  const autosave = useAutosave<Record<string, BudgetWrite>>(async (patch) => {
    for (const write of Object.values(patch)) {
      if (write.kind === 'delete') {
        await api.delete(`/api/v1/billing-platform/billing/credit-budgets/${encodeURIComponent(write.budget.policy_id)}`,
          { expected_version: write.budget.version })
        await queryClient.invalidateQueries({ queryKey })
        continue
      }
      // The version is read when the write goes, so a second change follows the first one's answer.
      const budget = queryClient.getQueryData<BillingCreditBudgetListV1>(queryKey)?.budgets
        .find((row) => row.policy_id === write.policyId)
      if (!budget) continue
      const list = await api.put<BillingCreditBudgetListV1>('/api/v1/billing-platform/billing/credit-budgets', {
        scope_type: budget.scope_type,
        scope_id: budget.scope_type === 'project' || budget.scope_type === 'run' ? budget.scope_id : undefined,
        period: budget.period,
        mode: write.rule,
        limit_credits: null,
        warn_threshold_percent: 100,
        degrade_model: null,
        degrade_provider: null,
        expected_version: budget.version,
      })
      queryClient.setQueryData(queryKey, list)
      setChosen((current) => Object.fromEntries(Object.entries(current)
        .filter(([policyId]) => policyId !== write.policyId)))
    }
  }, (patch, error) => {
    setRefusal(conflict(error) ? 'conflict' : 'failed')
    // Refused: each row goes back to what is stored, read again after a conflict.
    setChosen((current) => Object.fromEntries(Object.entries(current)
      .filter(([policyId]) => !(`rule:${policyId}` in patch))))
    void queryClient.invalidateQueries({ queryKey })
  })
  const write = (key: string, next: BudgetWrite) => {
    setRefusal(null)
    autosave.save({ [key]: next })
  }
  const choose = (budget: BillingCreditBudgetV1, rule: Rule) => {
    setChosen((current) => ({ ...current, [budget.policy_id]: rule }))
    if (rule !== budget.mode) write(`rule:${budget.policy_id}`, { kind: 'rule', policyId: budget.policy_id, rule })
  }

  return <Section title={t('budgets.title')} description={t('budgets.intro')}>
    {budgets.isLoading ? <Skeleton label={t('budgets.loading')} variant="list" /> : null}
    {budgets.isError ? <p role="alert">{t('budgets.loadError')}</p> : null}
    {budgets.data?.budgets.length === 0 ? <p>{t('budgets.empty')}</p> : null}
    {budgets.data && budgets.data.budgets.length > 0 ? (
      <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
        {budgets.data.budgets.map((budget) => {
          const name = `${t(`budgets.scope.${budget.scope_type}`)} · ${t(`budgets.period.${budget.period}`)}`
          const mode = chosen[budget.policy_id] ?? budget.mode
          return <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={budget.policy_id}>
            <div className="grid gap-1 text-sm">
              <p className="font-semibold">{name}</p>
              {canManageBilling ? null : <p>{t(`budgets.mode.${budget.mode}`)}{budget.limit_credits !== null
                ? ` · ${t('budgets.limit', { amount: budget.limit_credits })}` : ''}</p>}
              {budget.scope_type === 'project' || budget.scope_type === 'run'
                ? <p className="text-[color:var(--tx2)]">{budget.scope_type === 'project'
                  ? projects.data?.find((project) => project.id === budget.scope_id)?.name ?? budget.scope_id
                  : budget.scope_id}</p> : null}
              <p className="text-[color:var(--tx2)]">{t('budgets.spentHeld', {
                spent: budget.spent_credits, held: budget.held_credits,
              })}{budget.limit_credits === null ? ''
                : budget.remaining_credits !== null
                  ? ` · ${t('budgets.remaining', { amount: budget.remaining_credits })}`
                  : ` · ${t('budgets.unknownRemaining')}`}</p>
              {canManageBilling && older(mode) ? <p className="text-[color:var(--tx2)]">{t('budgets.olderHint')}</p> : null}
            </div>
            {canManageBilling ? <div className="flex flex-wrap items-center gap-2">
              <Select aria-label={t('budgets.modeFor', { budget: name })} className="w-auto" size="compact"
                value={mode} onChange={(event) => choose(budget, event.target.value as Rule)}>
                {older(mode) ? <option disabled value={mode}>{t(`budgets.mode.${mode}`)}</option> : null}
                {RULES.map((rule) => <option key={rule} value={rule}>{t(`budgets.mode.${rule}`)}</option>)}
              </Select>
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setPendingDelete(budget)} type="button">{t('budgets.delete')}</button>
            </div> : null}
          </li>
        })}
      </ul>
    ) : null}
    <SaveStatus
      error={refusal === 'conflict' ? commonT('autosave.conflict') : refusal ? t('budgets.saveError') : null}
      {...(refusal === 'conflict' ? {} : { onRetry: autosave.retry })}
      state={autosave.state}
    />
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
