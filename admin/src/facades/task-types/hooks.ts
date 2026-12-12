import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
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

export type { TaskTypeRecord }

type TypeListResponse = { types: TaskTypeRecord[] }

/**
 * A board's ticket types (docs/standards/ticket-types-and-epics.md). A type
 * belongs to a board, as a label does: the ticket dialog's Type field, the
 * board's type filter and Board → Settings → Types all read the one board's
 * list here.
 */
const boardTypesPath = (projectId: string, boardId: string) =>
  `/api/v1/tasks/projects/${projectId}/boards/${boardId}/types`

/** One board's types, in the board's order, with `taskCount`. */
export const useBoardTaskTypes = (projectId?: string | null, boardId?: string | null) => {
  const apiClient = useApiClient()
  return useQuery<TypeListResponse, Error, TaskTypeRecord[]>({
    // Held while a refetch runs — but only this board's: another board's types
    // are not this board's vocabulary, and offering them would set a type the
    // server refuses (`TYPE_NOT_ON_BOARD`).
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === boardId ? previous : undefined,
    queryKey: projectKeys.types(projectId ?? '', boardId ?? ''),
    queryFn: () => apiClient.get<TypeListResponse>(boardTypesPath(projectId ?? '', boardId ?? '')),
    select: (data) => data.types,
    enabled: Boolean(projectId && boardId),
  })
}

/**
 * The type a `409 TYPE_NAME_TAKEN` names — the board's own type of that name,
 * which the route returns in the error's `details` so a form can say which.
 * Read defensively and parsed, never trusted.
 */
export const takenTypeFromError = (error: unknown): TaskTypeRecord | null => {
  if (!(error instanceof ApiClientError) || error.code !== 'TYPE_NAME_TAKEN') return null
  const details = error.details as { type?: unknown } | null | undefined
  const parsed = TaskTypeRecordSchema.safeParse(details?.type)
  return parsed.success ? parsed.data : null
}

const invalidateTypes = (queryClient: ReturnType<typeof useQueryClient>, projectId: string) => {
  // The family root: every board's list.
  // A rename, recolour, re-mark or delete changes what every card carrying it draws.
  void queryClient.invalidateQueries({ queryKey: taskKeys.all })
  return queryClient.invalidateQueries({ queryKey: projectKeys.types(projectId) })
}

export const useCreateBoardTaskType = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskTypeRecord, Error, CreateTaskTypeBody>({
    mutationFn: (body) => apiClient.post<TaskTypeRecord>(boardTypesPath(projectId, boardId), body),
    onSuccess: () => invalidateTypes(queryClient, projectId),
  })
}

export const useUpdateBoardTaskType = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskTypeRecord, Error, UpdateTaskTypeBody & { id: string }>({
    mutationFn: ({ id, ...body }) =>
      apiClient.patch<TaskTypeRecord>(`${boardTypesPath(projectId, boardId)}/${id}`, body),
    onSuccess: () => invalidateTypes(queryClient, projectId),
  })
}

/** Delete one type, re-pointing its tickets to the chosen replacement (or none). */
export const useDeleteBoardTaskType = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<{ ok: true; ticketCount: number }, Error, DeleteTaskTypeBody & { id: string }>({
    mutationFn: ({ id, ...body }) =>
      apiClient.post<{ ok: true; ticketCount: number }>(`${boardTypesPath(projectId, boardId)}/${id}/delete`, body),
    onSuccess: () => invalidateTypes(queryClient, projectId),
  })
}
