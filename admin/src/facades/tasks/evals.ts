import { useQuery, useQueryClient } from '@tanstack/react-query'
import { TaskEvalsRecordSchema, type EditTaskEvalsBody, type TaskEvalsRecord } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from './keys'

/** A ticket's evals (docs/standards/ticket-activity.md → "Ticket evals"), read under the ticket's own entitlement. */
export const useTaskEvals = (taskId: string) => {
  const apiClient = useApiClient()
  return useQuery<TaskEvalsRecord>({
    queryKey: taskKeys.evals(taskId),
    queryFn: async () => TaskEvalsRecordSchema.parse(await apiClient.get(`/api/v1/tasks/${taskId}/evals`)),
  })
}

/**
 * One change at a time through the shared writer. The board's cards, the List
 * view and an epic's rows draw the ticked share, so every ticket list refreshes.
 */
export const useEditTaskEvals = () => {
  const apiClient = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ taskId, change }: { taskId: string; projectId: string | null; change: EditTaskEvalsBody }) =>
      TaskEvalsRecordSchema.parse(await apiClient.patch(`/api/v1/tasks/${taskId}/evals`, change)),
    onSuccess: (value, { taskId, projectId }) => {
      client.setQueryData(taskKeys.evals(taskId), value)
      void client.invalidateQueries({ queryKey: taskKeys.forProject() })
      if (projectId) void client.invalidateQueries({ queryKey: taskKeys.forProject(projectId) })
      void client.invalidateQueries({ queryKey: taskKeys.presented(taskId) })
      void client.invalidateQueries({ queryKey: taskKeys.epicTicketsAll })
      void client.invalidateQueries({ queryKey: taskKeys.listedAll })
    },
  })
}
