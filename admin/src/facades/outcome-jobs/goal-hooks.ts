import { useQueryClient } from '@tanstack/react-query'
import type { GoalView, GoalOwner } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { outcomeJobKeys } from './keys'

export const useGoalControl = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { owner: GoalOwner; revision: number; action: 'pause' | 'resume' | 'stop' }) =>
      api.post<GoalView>(`/api/goals/${input.owner.kind}/${input.owner.id}`,
        { revision: input.revision, action: input.action }),
    onSuccess: () => cache.invalidateQueries({ queryKey: outcomeJobKeys.all }),
  })
}
