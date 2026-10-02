import { useQueryClient } from '@tanstack/react-query'
import type { GroupTaskBody, GroupTaskResult } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from './keys'
import { projectKeys } from '../projects/keys'
import { iterationKeys } from '../iterations/keys'

export const useGroupTask = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, ...body }: GroupTaskBody & { taskId: string }) =>
      api.post<GroupTaskResult>(`/api/tasks/${taskId}/group`, body),
    onSettled: async (result, _error, input) => {
      const keys = [taskKeys.all, iterationKeys.all,
        ...(result ? [projectKeys.types(result.projectId)] : []),
        ...[...new Set([input.taskId, input.parentTaskId, result?.previousParentTaskId].filter(Boolean))]
          .map((id) => taskKeys.presented(id as string)),
      ]
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
  })
}
