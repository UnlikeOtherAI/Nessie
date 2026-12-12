import { GoalMetadataSchema, type GoalMetadata, type GoalOwner, type GoalView } from './goals.js'

export const GOAL_NO_PROGRESS_LIMIT = 2
export const parseGoalMetadata = (value: unknown): GoalMetadata | null => {
  if (value === null || value === undefined) return null
  return GoalMetadataSchema.parse(value)
}
export const goalView = (owner: GoalOwner, status: string, goal: GoalMetadata): GoalView => {
  const revision = goal.revisions.at(-1)!
  const terminal = status === 'completed' || status === 'done' ? 'complete'
    : status === 'stopped' || status === 'cancelled' ? 'cancelled' : null
  const reason = goal.suspension?.reason
  const state = terminal ?? (reason === 'user_pause' ? 'paused' : reason === 'budget' ? 'budget_limited'
    : reason === 'blocked' || reason === 'no_progress' || status === 'failed' ? 'blocked'
      : reason || status === 'needs_access' || status === 'waiting_machine' || status === 'parked' ? 'waiting' : 'active')
  return { owner, revision: revision.revision, objective: revision.spec.objective,
    criteria: revision.spec.criteria, state, blocker: goal.suspension?.detail ??
      (status === 'parked' ? 'Waiting for board review' : status === 'waiting_machine' ? 'Waiting for a machine' : null),
    // A budget suspension recorded before targets became advisory is resumed like a pause.
    canPause: !terminal && state !== 'paused', canResume: !terminal
      && ['paused', 'blocked', 'budget_limited'].includes(state) && status !== 'failed', canStop: !terminal }
}
export const completionProblems = (goal: GoalMetadata, unresolvedDependencies: number): string[] => {
  const problems = goal.revisions.at(-1)!.spec.criteria.filter((c) => c.required
    && !goal.evidence.some((e) => e.criterionId === c.id && e.result === 'satisfied'))
    .map((c) => `Criterion ${c.id} lacks evidence`)
  if (unresolvedDependencies) problems.push('Required access, helper, approval or question remains unresolved')
  if (goal.suspension) problems.push('Resolve the suspended work before completion')
  return problems
}
export const accountGoalTurn = (goal: GoalMetadata, input: {
  runId: string; toolCalls: number; stateChanged: boolean; registeredWait: boolean
}): GoalMetadata => {
  if (goal.settledRunIds.includes(input.runId)) return goal
  const noProgressTurns = input.toolCalls === 0 && !input.stateChanged && !input.registeredWait
    ? goal.noProgressTurns + 1 : 0
  return { ...goal, cursor: goal.cursor + 1, noProgressTurns,
    settledRunIds: [...goal.settledRunIds, input.runId],
    suspension: noProgressTurns >= GOAL_NO_PROGRESS_LIMIT && !goal.suspension
      ? { reason: 'no_progress', detail: 'Two turns made no observable progress. Resume after supplying direction.' }
      : goal.suspension }
}
