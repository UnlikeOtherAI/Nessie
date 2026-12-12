import { TaskEvalsRecordSchema, type EditTaskEvalsBody, type TaskEvalsRecord } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from './keys'

export const useTaskEvals = (taskId: string) =>
  useApiQuery<TaskEvalsRecord>({
    queryFn: async (api) => TaskEvalsRecordSchema.parse(await api.get(`/api/tasks/${taskId}/evals`)),
    queryKey: taskKeys.evals(taskId),
  })

export const useEditTaskEvals = () =>
  useApiMutation({
    invalidate: (_value, { taskId, projectId }) => [
      taskKeys.forProject(),
      ...(projectId ? [taskKeys.forProject(projectId)] : []),
      taskKeys.presented(taskId),
      taskKeys.epicTicketsAll,
      taskKeys.listedAll,
    ],
    mutationFn: async (
      api,
      { taskId, change }: { taskId: string; projectId: string | null; change: EditTaskEvalsBody },
    ) => TaskEvalsRecordSchema.parse(await api.patch(`/api/tasks/${taskId}/evals`, change)),
    onSuccess: (value, { taskId }, { queryClient }) => {
      queryClient.setQueryData(taskKeys.evals(taskId), value)
    },
  })
