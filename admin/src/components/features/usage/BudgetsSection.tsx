import { useState } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useDeleteBudget } from '../../../facades/usage/hooks'
import type { BudgetScopeType, BudgetStatus } from '../../../facades/usage/types'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import {
  BUDGET_MODE_LABEL,
  BUDGET_PERIOD_LABEL,
  BUDGET_SCOPE_LABEL,
  budgetScopeTitle,
  budgetStanding,
  describeBudgetRule,
  describeBudgetSpend,
  describeBudgetStorage,
} from './budget-presentation'

// The one hierarchy, widest first, so the list reads the way the rules apply.
const SCOPE_ORDER: Record<BudgetScopeType, number> = { organization: 0, project: 2, team: 1 }

const byHierarchy = (left: BudgetStatus, right: BudgetStatus): number =>
  SCOPE_ORDER[left.scopeType] - SCOPE_ORDER[right.scopeType]
  || budgetScopeTitle(left).localeCompare(budgetScopeTitle(right))

type BudgetsSectionProps = {
  budgets: UseQueryResult<BudgetStatus[]>
  onEdit: (budget: BudgetStatus) => void
}

/**
 * Admin › Usage and limits › Budgets: a cap on what the organisation, a team
 * or a project may spend each period, in local units — tokens and estimated US
 * dollars — never the billing service's credits.
 */
export const BudgetsSection = ({ budgets, onEdit }: BudgetsSectionProps) => {
  const remove = useDeleteBudget()
  const [pendingDelete, setPendingDelete] = useState<BudgetStatus | null>(null)
  const rows = [...(budgets.data ?? [])].sort(byHierarchy)

  return (
    <Section
      description={
        'A budget caps what the organisation, a team or a project may spend each week, month or '
        + 'year. The most specific one applies: a project’s own budget, then its team’s, then the '
        + 'organisation’s.'
      }
      title="Budgets"
    >
      <QueryState
        emptyLabel="No budgets yet. New budget sets a cap for the organisation, a team or a project."
        errorLabel="Budgets could not be loaded."
        isEmpty={rows.length === 0}
        loadingLabel="Loading budgets…"
        query={budgets}
      >
        {() => (
          <RowList label="Budgets">
            {rows.map((budget) => {
              const standing = budgetStanding(budget)
              return (
                <Row
                  key={`${budget.scopeType}:${budget.scopeId}`}
                  subtitle={(
                    <span className="grid gap-0.5">
                      <span>{describeBudgetRule(budget)}</span>
                      {budget.mode === 'off' || budget.mode === 'unlimited' ? null : (
                        <span>{describeBudgetSpend(budget)}</span>
                      )}
                      <span>{describeBudgetStorage(budget)}</span>
                    </span>
                  )}
                  title={(
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span>{budgetScopeTitle(budget)}</span>
                      <span className="text-xs font-normal text-[color:var(--tx3)]">
                        {BUDGET_SCOPE_LABEL[budget.scopeType]} · {BUDGET_MODE_LABEL[budget.mode]}
                        {budget.mode === 'off' || budget.mode === 'unlimited'
                          ? ''
                          : ` · ${BUDGET_PERIOD_LABEL[budget.period]}`}
                      </span>
                    </span>
                  )}
                  trailing={(
                    <span className="flex items-center gap-2">
                      <Pill size="sm" tone={standing.tone} uppercase={false}>{standing.label}</Pill>
                      <button
                        className="admin-button admin-button-secondary admin-button-compact"
                        onClick={() => onEdit(budget)}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className="admin-button admin-button-secondary admin-button-compact"
                        disabled={remove.isPending}
                        onClick={() => setPendingDelete(budget)}
                        type="button"
                      >
                        Delete
                      </button>
                    </span>
                  )}
                />
              )
            })}
          </RowList>
        )}
      </QueryState>
      {remove.isError
        ? <FormError>{formErrorMessage(remove.error, 'The budget could not be deleted.')}</FormError>
        : null}

      <ConfirmDialog
        body={pendingDelete
          ? `${budgetScopeTitle(pendingDelete)} will follow the budget above it, if there is one. You can set a new budget later.`
          : undefined}
        confirmLabel="Delete budget"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return
          remove.mutate(
            { scopeId: pendingDelete.scopeId, scopeType: pendingDelete.scopeType },
            { onSettled: () => setPendingDelete(null) },
          )
        }}
        open={pendingDelete !== null}
        pending={remove.isPending}
        title="Delete this budget?"
      />
    </Section>
  )
}
