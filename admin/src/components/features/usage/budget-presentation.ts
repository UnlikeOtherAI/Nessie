import i18n from '../../../i18n/i18n'
import type {
  BudgetMode,
  BudgetPeriod,
  BudgetScopeType,
  BudgetStatus,
} from '../../../facades/usage/types'
import type { ChoiceOption } from '../../shared/ChoiceGroup'
import { formatBytes, formatTokens, formatUsd } from './usage-format'

const t = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(`presentation.${key}`, { ns: 'opsBudget', ...options })

const modes: BudgetMode[] = ['off', 'warn', 'enforce', 'degrade', 'unlimited']

export const budgetModeLabel = (mode: BudgetMode): string => t(`mode.${mode}`)

export const budgetModeOptions = (): ChoiceOption<BudgetMode>[] => modes.map((value) => ({
  description: t(`modeDescription.${value}`),
  label: budgetModeLabel(value),
  value,
}))

export const budgetPeriodLabel = (period: BudgetPeriod): string => t(`period.${period}`)

export const budgetScopeLabel = (scope: BudgetScopeType): string => t(`scope.${scope}`)

/** The scope's name, or what it was when it no longer exists. */
export const budgetScopeTitle = (budget: Pick<BudgetStatus, 'scopeName' | 'scopeType'>): string => {
  if (budget.scopeName) return budget.scopeName
  if (budget.scopeType === 'organization') return t('removed.organization')
  return t(budget.scopeType === 'team' ? 'removed.team' : 'removed.project')
}

const capPhrase = (budget: BudgetStatus): string | null => {
  const caps = [
    budget.costLimitUsd !== null ? t('cap.cost', { amount: formatUsd(budget.costLimitUsd) }) : null,
    budget.tokenLimit !== null ? t('cap.tokens', { tokens: formatTokens(budget.tokenLimit) }) : null,
  ].filter((cap): cap is string => cap !== null)
  return caps.length ? t(`cap.period.${budget.period}`, { caps: caps.join(t('cap.joiner')) }) : null
}

/** What the budget does, in one sentence. */
export const describeBudgetRule = (budget: BudgetStatus): string => {
  if (budget.mode === 'off') return t('rule.inherits')
  if (budget.mode === 'unlimited') return t('rule.unlimited')
  const caps = capPhrase(budget)
  if (!caps) return t('rule.noCap')
  const percent = new Intl.NumberFormat(i18n.resolvedLanguage || i18n.language || 'en-GB')
    .format(budget.warnThresholdPercent)
  if (budget.mode === 'warn') return t('rule.warn', { caps, percent })
  if (budget.mode === 'enforce') {
    return t(budget.blockHumansWhenOver ? 'rule.enforcePeople' : 'rule.enforce', { caps, percent })
  }
  return t('rule.degrade', { caps, model: budget.degradeModel ?? t('rule.cheaperModel'), percent })
}

/** What has been used against it this period. */
export const describeBudgetSpend = (budget: BudgetStatus): string =>
  t(`spend.${budget.period}`, {
    tokens: formatTokens(budget.spentTokens),
    amount: formatUsd(budget.spentUsd),
  })

/** Storage copy remains descriptive and does not alter enforcement. */
export const describeBudgetStorage = (budget: BudgetStatus): string => {
  const used = formatBytes(Number(budget.storageUsedBytes))
  return budget.storageLimitBytes === null
    ? t('storage.noCap', { used })
    : t('storage.capped', { used, cap: formatBytes(Number(budget.storageLimitBytes)) })
}

export type BudgetStanding = { label: string; tone: 'danger' | 'muted' | 'success' | 'warning' }

/** The chip beside a budget: how far through its cap it is. */
export const budgetStanding = (budget: BudgetStatus): BudgetStanding => {
  if (budget.mode === 'off') return { label: budgetModeLabel('off'), tone: 'muted' }
  if (budget.mode === 'unlimited') return { label: budgetModeLabel('unlimited'), tone: 'muted' }
  if (budget.percentUsed === null) return { label: t('standing.noCap'), tone: 'muted' }
  if (budget.level === 'over') return { label: t('standing.over'), tone: 'danger' }
  const percent = new Intl.NumberFormat(i18n.resolvedLanguage || i18n.language || 'en-GB')
    .format(budget.percentUsed)
  return {
    label: t('standing.used', { percent }),
    tone: budget.level === 'warn' ? 'warning' : 'success',
  }
}
