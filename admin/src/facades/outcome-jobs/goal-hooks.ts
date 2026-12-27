import type { GoalOwner, GoalView } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { outcomeJobKeys } from './keys'

export const useActivateTicketGoal = (id: string) =>
  useApiMutation<GoalView>({
    waitForInvalidation: true,
    invalidate: [taskKeys.all, outcomeJobKeys.all],
    mutationFn: (api) => api.post<GoalView>(`/api/v1/tasks/goals/ticket_work/${id}/activate`),
  })

export const useGoalControl = () =>
  useApiMutation<GoalView, { owner: GoalOwner; revision: number; action: 'pause' | 'resume' | 'stop' }>({
    waitForInvalidation: true,
    invalidate: [taskKeys.all, outcomeJobKeys.all],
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
