import { GoalBudgetError } from '@nessie/team-admin'

/** Only final technical-cap denials stop the run; held capacity must retry. */
export const isRootAllowanceExhausted = (error: unknown): boolean =>
  error instanceof GoalBudgetError
  && ['GOAL_BUDGET_EXHAUSTED', 'GOAL_TOOL_LIMIT', 'GOAL_WALL_LIMIT'].includes(error.code)

/** Safe member-facing category; exact bounds remain in the private Run diagnostic field. */
export const rootInputAllowanceDenied = (error: unknown): boolean =>
  isRootAllowanceExhausted(error) && error instanceof GoalBudgetError
  && error.inferenceDenial?.inputCannotFit === true
