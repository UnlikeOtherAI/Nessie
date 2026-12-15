import type {
  GroupTaskBody,
  GroupTaskResult,
  ReorderEpicColumnBody,
  ReorderEpicColumnResult,
} from '@nessie/schemas'
import { iterationKeys } from '../iterations/keys'
import { projectKeys } from '../projects/keys'
import { useApiMutation } from '../shared/api-hooks'
import { taskKeys } from './keys'

export const useGroupTask = () =>
  useApiMutation({
    mutationFn: (api, { taskId, ...body }: GroupTaskBody & { taskId: string }) =>
      api.post<GroupTaskResult>(`/api/v1/tasks/${taskId}/group`, body),
    onSettled: async (result, _error, input, { queryClient }) => {
      const keys = [
        taskKeys.all,
        iterationKeys.all,
        ...(result ? [projectKeys.types(result.projectId)] : []),
        ...[...new Set([input.taskId, input.parentTaskId, result?.previousParentTaskId].filter(Boolean))]
          .map((id) => taskKeys.presented(id as string)),
      ]
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
  })

/** Reorder an epic projection using its stage and a visible neighboring root. */
export const useReorderEpicColumn = () =>
  useApiMutation({
    mutationFn: (api, { taskId, ...body }: ReorderEpicColumnBody & { taskId: string }) =>
      api.post<ReorderEpicColumnResult>(`/api/v1/tasks/${taskId}/epic-column-order`, body),
    onSettled: async (_d, _e, _v, { queryClient }) => {
      await Promise.all(
        [taskKeys.all, iterationKeys.all].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      )
    },
  })
