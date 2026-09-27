import type {
  BudgetMode,
  BudgetPeriod,
  BudgetScopeType,
  BudgetStatus,
} from '../../../facades/usage/types'
import type { ChoiceOption } from '../../shared/ChoiceGroup'
import { formatBytes, formatTokens, formatUsd } from './usage-format'

// A budget in words. The stored modes are `off · warn · enforce · degrade ·
// unlimited`; a person reads Inherit · Warn · Stop automations · Switch to a
// cheaper model · Unlimited (plan §8.6), and a row is a sentence, never
// `team · enforce · monthly`.

export const BUDGET_MODE_LABEL: Record<BudgetMode, string> = {
  degrade: 'Switch to a cheaper model',
  enforce: 'Stop automations',
  off: 'Inherit',
  unlimited: 'Unlimited',
  warn: 'Warn',
}

export const BUDGET_MODE_OPTIONS: ChoiceOption<BudgetMode>[] = [
  {
    description: 'No budget of its own: the budget above it applies.',
    label: BUDGET_MODE_LABEL.off,
    value: 'off',
  },
  {
    description: 'Tell the owners when spending reaches the warning level. Nothing is stopped.',
    label: BUDGET_MODE_LABEL.warn,
    value: 'warn',
  },
  {
    description: 'Over the cap, scheduled and automatic runs stop. People’s own requests keep working unless you stop them too.',
    label: BUDGET_MODE_LABEL.enforce,
    value: 'enforce',
  },
  {
    description: 'Over the cap, work carries on with a cheaper model you choose.',
    label: BUDGET_MODE_LABEL.degrade,
    value: 'degrade',
  },
  {
    description: 'No cap here, and the budgets above it do not apply.',
    label: BUDGET_MODE_LABEL.unlimited,
    value: 'unlimited',
  },
]

export const BUDGET_PERIOD_LABEL: Record<BudgetPeriod, string> = {
  monthly: 'Each month',
  weekly: 'Each week',
  yearly: 'Each year',
}

const PERIOD_PHRASE: Record<BudgetPeriod, string> = {
  monthly: 'this month',
  weekly: 'this week',
  yearly: 'this year',
}

const PER_PERIOD: Record<BudgetPeriod, string> = {
  monthly: 'a month',
  weekly: 'a week',
  yearly: 'a year',
}

export const BUDGET_SCOPE_LABEL: Record<BudgetScopeType, string> = {
  organization: 'Organisation',
  project: 'Project',
  team: 'Team',
}

/** The scope's name, or what it was when it no longer exists. */
export const budgetScopeTitle = (budget: Pick<BudgetStatus, 'scopeName' | 'scopeType'>): string => {
  if (budget.scopeName) return budget.scopeName
  if (budget.scopeType === 'organization') return 'The organisation'
  return budget.scopeType === 'team' ? 'A removed team' : 'A removed project'
}

/** The caps a capped mode acts on, or null when it has none. */
const capsPhrase = (budget: BudgetStatus): string | null => {
  const caps = [
    budget.costLimitUsd !== null ? `an estimated ${formatUsd(budget.costLimitUsd)}` : null,
    budget.tokenLimit !== null ? `${formatTokens(budget.tokenLimit)} tokens` : null,
  ].filter((cap): cap is string => cap !== null)
  return caps.length === 0 ? null : `${caps.join(' or ')} ${PER_PERIOD[budget.period]}`
}

/** What the budget does, in one sentence. */
export const describeBudgetRule = (budget: BudgetStatus): string => {
  if (budget.mode === 'off') return 'Inherits the budget above it.'
  if (budget.mode === 'unlimited') return 'No cap, and the budgets above it do not apply.'
  const caps = capsPhrase(budget)
  if (!caps) return 'Has no cap yet, so it never warns or stops anything.'
  const warning = `warns the owners at ${budget.warnThresholdPercent}%`
  if (budget.mode === 'warn') return `Capped at ${caps}; ${warning}.`
  if (budget.mode === 'enforce') {
    const stopped = budget.blockHumansWhenOver ? 'automations and people’s requests stop' : 'automations stop'
    return `Over ${caps}, ${stopped}; ${warning}.`
  }
  return `Over ${caps}, work switches to ${budget.degradeModel ?? 'a cheaper model'}; ${warning}.`
}

/** What has been used against it this period. */
export const describeBudgetSpend = (budget: BudgetStatus): string =>
  `${formatTokens(budget.spentTokens)} tokens and an estimated ${formatUsd(budget.spentUsd)} ${PERIOD_PHRASE[budget.period]}.`

export const describeBudgetStorage = (budget: BudgetStatus): string => {
  const stored = formatBytes(Number(budget.storageUsedBytes))
  return budget.storageLimitBytes === null
    ? `${stored} stored; no storage cap.`
    : `${stored} stored of a ${formatBytes(Number(budget.storageLimitBytes))} storage cap.`
}

export type BudgetStanding = { label: string; tone: 'danger' | 'muted' | 'success' | 'warning' }

/** The chip beside a budget: how far through its cap it is. */
export const budgetStanding = (budget: BudgetStatus): BudgetStanding => {
  if (budget.mode === 'off') return { label: 'Inherits', tone: 'muted' }
  if (budget.mode === 'unlimited') return { label: 'Unlimited', tone: 'muted' }
  if (budget.percentUsed === null) return { label: 'No cap', tone: 'muted' }
  if (budget.level === 'over') return { label: 'Over its cap', tone: 'danger' }
  return {
    label: `${budget.percentUsed}% used`,
    tone: budget.level === 'warn' ? 'warning' : 'success',
  }
}
