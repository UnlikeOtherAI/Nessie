import type { GoalOwner, GoalView } from '@nessie/schemas'
import { claimError } from '../../lib/claimed-errors'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { outcomeJobKeys } from './keys'
import { useOwnerActionState } from './owner-action-state'

export const useActivateTicketGoal = (id: string) =>
  useApiMutation<GoalView>({
    onError: claimError, // TicketGoalControls shows the refusal beside Run as goal.
    waitForInvalidation: true,
    invalidate: [taskKeys.all, outcomeJobKeys.all],
    mutationFn: (api) => api.post<GoalView>(`/api/v1/tasks/goals/ticket_work/${id}/activate`),
  })

type GoalCommand = { owner: GoalOwner; revision: number; action: 'pause' | 'resume' | 'stop'; rootRunId?: string | null }

export const useGoalControl = (goal: GoalView, rootRunId?: string | null) => {
  const { busy, latestError, scope } = useOwnerActionState(goal.owner)
  const control = useApiMutation<GoalView, GoalCommand>({
    scope,
    // Claim the inline error before refreshing the owner's revision.
    onError: claimError,
    waitForInvalidation: true,
    // A refusal may mean the goal changed since it was displayed. Refresh the
    // owning view, but leave the decision to act on a new revision to the reader.
    invalidateOnSettled: (_data, error, { owner, rootRunId: run }) => {
      if (!error) return [taskKeys.all, outcomeJobKeys.all]
      const view = outcomeJobKeys.goal(owner.kind, owner.id)
      if (owner.kind === 'ticket_work') return [view]
      return [view, outcomeJobKeys.detail(owner.id), ...(run ? [outcomeJobKeys.rootRun(run)] : [])]
    },
    mutationFn: (api, input) =>
      api.post<GoalView>(`/api/v1/tasks/goals/${input.owner.kind}/${input.owner.id}`, {
        action: input.action,
        revision: input.revision,
      }),
  })
  return {
    busy,
    failure: control.isError && latestError === control.error ? control.error : null,
    press: (action: GoalCommand['action']) => {
      if (!busy) control.mutate({ action, owner: goal.owner, revision: goal.revision, rootRunId })
    },
  }
}

export const useGoalView = (owner: GoalOwner, enabled: boolean) =>
  useApiQuery<GoalView>({
    enabled,
    path: `/api/v1/tasks/goals/${owner.kind}/${owner.id}`,
    placeholderData: undefined,
    queryKey: outcomeJobKeys.goal(owner.kind, owner.id),
  })
