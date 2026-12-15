import type {
  TaskFieldConfig,
  TaskFieldDefinitionRecord,
  TaskFieldOption,
  TaskFieldType,
} from '@nessie/schemas'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type { TaskFieldConfig, TaskFieldDefinitionRecord, TaskFieldOption, TaskFieldType }

export const useTaskFields = (projectId?: string) =>
  useApiQuery<TaskFieldDefinitionRecord[]>({
    enabled: Boolean(projectId),
    keepPrevious: true,
    path: `/api/v1/tasks/projects/${projectId}/fields`,
    queryKey: projectKeys.fields(projectId ?? ''),
  })

export const useCreateTaskField = (projectId: string) =>
  useApiMutation<TaskFieldDefinitionRecord, {
    name: string
    type: TaskFieldType
    options?: TaskFieldOption[]
    config?: TaskFieldConfig
    showOnCard?: boolean
  }>({
    invalidate: [projectKeys.fields(projectId), taskKeys.all],
    mutationFn: (api, input) => api.post(`/api/v1/tasks/projects/${projectId}/fields`, input),
  })

export const useUpdateTaskField = (projectId: string) =>
  useApiMutation<TaskFieldDefinitionRecord, {
    id: string
    name?: string
    options?: TaskFieldOption[]
    config?: TaskFieldConfig
    showOnCard?: boolean
    position?: number
  }>({
    invalidate: [projectKeys.fields(projectId), taskKeys.all],
    mutationFn: (api, { id, ...body }) => api.patch(`/api/v1/tasks/projects/${projectId}/fields/${id}`, body),
  })

export const useDeleteTaskField = (projectId: string) =>
  useApiMutation<{ ok: true }, string>({
    invalidate: [projectKeys.fields(projectId), taskKeys.all],
    mutationFn: (api, fieldId) => api.delete(`/api/v1/tasks/projects/${projectId}/fields/${fieldId}`),
  })
