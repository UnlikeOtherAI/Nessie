import type { CreateTaskChecklistBody, EditTaskChecklistBody, TaskChecklistRecord } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from './keys'

export const useTaskChecklist = (taskId: string) =>
  useApiQuery<TaskChecklistRecord | null>({
    path: `/api/v1/tasks/${taskId}/checklist`,
    queryKey: taskKeys.checklist(taskId),
  })

export const useCreateTaskChecklist = () =>
  useApiMutation({
    mutationFn: (api, { taskId, ...body }: CreateTaskChecklistBody & { taskId: string }) =>
      api.post<TaskChecklistRecord>(`/api/v1/tasks/${taskId}/checklist`, body),
    onSuccess: (value, { taskId }, { queryClient }) => {
      queryClient.setQueryData(taskKeys.checklist(taskId), value)
      void queryClient.invalidateQueries({ queryKey: taskKeys.checklist(taskId) })
    },
  })

export const useEditTaskChecklist = () =>
  useApiMutation({
    mutationFn: (api, { taskId, change }: { taskId: string; change: EditTaskChecklistBody }) =>
      api.patch<TaskChecklistRecord | null>(`/api/v1/tasks/${taskId}/checklist`, change),
    onSuccess: (value, { taskId }, { queryClient }) => {
      queryClient.setQueryData(taskKeys.checklist(taskId), value)
      void queryClient.invalidateQueries({ queryKey: taskKeys.checklist(taskId) })
    },
  })
