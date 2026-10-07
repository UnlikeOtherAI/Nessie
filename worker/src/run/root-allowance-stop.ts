import { GoalBudgetError } from '@nessie/team-admin'

/** Only final technical-cap denials stop the run; held capacity must retry. */
export const isRootAllowanceExhausted = (error: unknown): boolean =>
  error instanceof GoalBudgetError
  && ['GOAL_BUDGET_EXHAUSTED', 'GOAL_TOOL_LIMIT', 'GOAL_WALL_LIMIT'].includes(error.code)
