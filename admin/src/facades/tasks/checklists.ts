import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CreateTaskChecklistBody, EditTaskChecklistBody, TaskChecklistRecord } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from './keys'

export const useTaskChecklist = (taskId: string) => {
  const apiClient = useApiClient()
  return useQuery<TaskChecklistRecord | null>({
    // Never replay another ticket's instructions/results while this entitlement resolves.
    queryKey: taskKeys.checklist(taskId), queryFn: () => apiClient.get(`/api/v1/tasks/${taskId}/checklist`),
  })
}
export const useCreateTaskChecklist = () => {
  const apiClient = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, ...body }: CreateTaskChecklistBody & { taskId: string }) =>
      apiClient.post<TaskChecklistRecord>(`/api/v1/tasks/${taskId}/checklist`, body),
    onSuccess: (value, { taskId }) => {
      client.setQueryData(taskKeys.checklist(taskId), value)
      void client.invalidateQueries({ queryKey: taskKeys.checklist(taskId) })
    },
  })
}
export const useEditTaskChecklist = () => {
  const apiClient = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, change }: { taskId: string; change: EditTaskChecklistBody }) =>
      apiClient.patch<TaskChecklistRecord | null>(`/api/v1/tasks/${taskId}/checklist`, change),
    onSuccess: (value, { taskId }) => {
      client.setQueryData(taskKeys.checklist(taskId), value)
      void client.invalidateQueries({ queryKey: taskKeys.checklist(taskId) })
    },
  })
}
