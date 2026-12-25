import { Skeleton } from '../../primitives/Skeleton'
import { Select } from '../../shared/FormControls'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'
import { older, RULES, type Rule, useCreditBudgets } from './useCreditBudgets'

export const CreditBudgetsSection = ({ scopeKey, canManageBilling }: {
  scopeKey: string; canManageBilling: boolean
}) => {
  const { t, commonT, projects, budgets, autosave, refusal, chosen, choose, pendingDelete,
    setPendingDelete, confirmDelete } = useCreditBudgets({ scopeKey, canManageBilling })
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
      onConfirm={confirmDelete}
      open={pendingDelete !== null}
      title={t('budgets.deleteTitle')}
    />
  </Section>
}
