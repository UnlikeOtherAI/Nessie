import { useQuery, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  TaskTypeRecordSchema,
  type CreateTaskTypeBody,
  type DeleteTaskTypeBody,
  type TaskTypeRecord,
  type UpdateTaskTypeBody,
} from '@nessie/schemas'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'

export type { TaskTypeRecord }

type TypeListResponse = { types: TaskTypeRecord[] }

const boardTypesPath = (projectId: string, boardId: string) =>
  `/api/v1/tasks/projects/${projectId}/boards/${boardId}/types`

export const useBoardTaskTypes = (projectId?: string | null, boardId?: string | null) => {
  const apiClient = useApiClient()
  return useQuery<TypeListResponse, Error, TaskTypeRecord[]>({
    enabled: Boolean(projectId && boardId),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === boardId ? previous : undefined,
    queryFn: () => apiClient.get<TypeListResponse>(boardTypesPath(projectId ?? '', boardId ?? '')),
    queryKey: projectKeys.types(projectId ?? '', boardId ?? ''),
    select: (data) => data.types,
  })
}

export const takenTypeFromError = (error: unknown): TaskTypeRecord | null => {
  if (!(error instanceof ApiClientError) || error.code !== 'TYPE_NAME_TAKEN') return null
  const details = error.details as { type?: unknown } | null | undefined
  const parsed = TaskTypeRecordSchema.safeParse(details?.type)
  return parsed.success ? parsed.data : null
}

const refreshTaskTypes = (projectId: string) =>
  (_data: unknown, _variables: unknown, { queryClient }: { queryClient: QueryClient }) => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    return queryClient.invalidateQueries({ queryKey: projectKeys.types(projectId) })
  }

export const useCreateBoardTaskType = (projectId: string, boardId: string) =>
  useApiMutation<TaskTypeRecord, CreateTaskTypeBody>({
    mutationFn: (api, body) => api.post(boardTypesPath(projectId, boardId), body),
    onSuccess: refreshTaskTypes(projectId),
  })

export const useUpdateBoardTaskType = (projectId: string, boardId: string) =>
  useApiMutation<TaskTypeRecord, UpdateTaskTypeBody & { id: string }>({
    mutationFn: (api, { id, ...body }) => api.patch(`${boardTypesPath(projectId, boardId)}/${id}`, body),
    onSuccess: refreshTaskTypes(projectId),
  })

export const useDeleteBoardTaskType = (projectId: string, boardId: string) =>
  useApiMutation<{ ok: true; ticketCount: number }, DeleteTaskTypeBody & { id: string }>({
    mutationFn: (api, { id, ...body }) => api.post(`${boardTypesPath(projectId, boardId)}/${id}/delete`, body),
    onSuccess: refreshTaskTypes(projectId),
  })
