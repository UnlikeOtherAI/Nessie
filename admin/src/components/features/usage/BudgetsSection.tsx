import { useState } from 'react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation('opsBudget')
  const remove = useDeleteBudget()
  const [pendingDelete, setPendingDelete] = useState<BudgetStatus | null>(null)
  const rows = [...(budgets.data ?? [])].sort(byHierarchy)

  return (
    <Section
      description={t('description')}
      title={t('title')}
    >
      <QueryState
        emptyLabel={t('noBudgets')}
        errorLabel={t('loadFailed')}
        isEmpty={rows.length === 0}
        loadingLabel={t('loading')}
        query={budgets}
      >
        {() => (
          <RowList label={t('configuredBudgets', { count: rows.length })}>
            {rows.map((budget) => {
              const standing = budgetStanding(budget)
              const actions = (
                <>
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => onEdit(budget)}
                    type="button"
                  >
                    {t('edit')}
                  </button>
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    disabled={remove.isPending}
                    onClick={() => setPendingDelete(budget)}
                    type="button"
                  >
                    {t('delete')}
                  </button>
                </>
              )
              // The rule is sentences, so it is the row's body rather than
              // its one-line subtitle, which would cut it off on a phone.
              // There the buttons move under it: beside the pill they left
              // the sentences a third of the row.
              return (
                <Row
                  key={`${budget.scopeType}:${budget.scopeId}`}
                  title={budgetScopeTitle(budget)}
                  trailing={(
                    <span className="flex items-center gap-2">
                      <Pill size="sm" tone={standing.tone} uppercase={false}>{standing.label}</Pill>
                      <span className="hidden items-center gap-2 sm:flex">{actions}</span>
                    </span>
                  )}
                >
                  <span className="mt-0.5 grid gap-0.5 text-xs text-[color:var(--tx3)]">
                    <span>
                      {BUDGET_SCOPE_LABEL[budget.scopeType]} · {BUDGET_MODE_LABEL[budget.mode]}
                      {budget.mode === 'off' || budget.mode === 'unlimited'
                        ? ''
                        : ` · ${BUDGET_PERIOD_LABEL[budget.period]}`}
                    </span>
                    <span>{describeBudgetRule(budget)}</span>
                    {budget.mode === 'off' || budget.mode === 'unlimited' ? null : (
                      <span>{describeBudgetSpend(budget)}</span>
                    )}
                    <span>{describeBudgetStorage(budget)}</span>
                  </span>
                  <span className="mt-2 flex gap-2 sm:hidden">{actions}</span>
                </Row>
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
          ? t('form.deleteBody', { scope: budgetScopeTitle(pendingDelete) })
          : undefined}
        confirmLabel={t('deleteBudget')}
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
        title={t('deleteTitle')}
      />
    </Section>
  )
}
