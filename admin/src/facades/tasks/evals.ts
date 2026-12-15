import { TaskEvalsRecordSchema, type EditTaskEvalsBody, type TaskEvalsRecord } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from './keys'

export const useTaskEvals = (taskId: string) =>
  useApiQuery<TaskEvalsRecord>({
    queryFn: async (api) => TaskEvalsRecordSchema.parse(await api.get(`/api/v1/tasks/${taskId}/evals`)),
    queryKey: taskKeys.evals(taskId),
  })

export const useEditTaskEvals = () =>
  useApiMutation({
    mutationFn: async (
      api,
      { taskId, change }: { taskId: string; projectId: string | null; change: EditTaskEvalsBody },
    ) => TaskEvalsRecordSchema.parse(await api.patch(`/api/v1/tasks/${taskId}/evals`, change)),
    onSuccess: (value, { taskId, projectId }, { queryClient }) => {
      queryClient.setQueryData(taskKeys.evals(taskId), value)
      void queryClient.invalidateQueries({ queryKey: taskKeys.forProject() })
      if (projectId) void queryClient.invalidateQueries({ queryKey: taskKeys.forProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.presented(taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.epicTicketsAll })
      void queryClient.invalidateQueries({ queryKey: taskKeys.listedAll })
    },
  })
