import type { GoalOwner, GoalView } from '@nessie/schemas'
import { claimError } from '../../lib/claimed-errors'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { outcomeJobKeys } from './keys'

export const useActivateTicketGoal = (id: string) =>
  useApiMutation<GoalView>({
    onError: claimError, // TicketGoalControls shows the refusal beside Run as goal.
    waitForInvalidation: true,
    invalidate: [taskKeys.all, outcomeJobKeys.all],
    mutationFn: (api) => api.post<GoalView>(`/api/v1/tasks/goals/ticket_work/${id}/activate`),
  })

export const useGoalControl = () =>
  useApiMutation<GoalView, { owner: GoalOwner; revision: number; action: 'pause' | 'resume' | 'stop' }>({
    // Claim the inline error before the revision refresh delays the control's callback.
    onError: claimError,
    waitForInvalidation: true,
    // A refusal may mean the goal changed since it was displayed. Refresh the
    // owning view, but leave the decision to act on a new revision to the reader.
    invalidateOnSettled: (_data, error, { owner }) => {
      if (!error) return [taskKeys.all, outcomeJobKeys.all]
      const goal = outcomeJobKeys.goal(owner.kind, owner.id)
      return owner.kind === 'outcome_job' ? [goal, outcomeJobKeys.detail(owner.id)] : [goal]
    },
    mutationFn: (api, input) =>
      api.post<GoalView>(`/api/v1/tasks/goals/${input.owner.kind}/${input.owner.id}`, {
        action: input.action,
        revision: input.revision,
      }),
  })

export const useGoalView = (owner: GoalOwner, enabled: boolean) =>
  useApiQuery<GoalView>({
    enabled,
    path: `/api/v1/tasks/goals/${owner.kind}/${owner.id}`,
    placeholderData: undefined,
    queryKey: outcomeJobKeys.goal(owner.kind, owner.id),
  })
