import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  BoardColumnRecord,
  BoardFilter,
  BoardRecord,
  BoardTasksResponse,
  ColumnCategory,
  RemoveBoardBody,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { refreshProjectAdministrationAfterForbidden } from '../projects/administration'
import { projectKeys } from '../projects/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { fetchBoardTasks, fetchProjectBoards } from './fetchers'

export { fetchBoardTasks, fetchProjectBoards }
export type { BoardColumnRecord, BoardFilter, BoardRecord, ColumnCategory }
export type { BoardTaskRecord, BoardTasksResponse } from '@nessie/schemas'

export const useProjectBoards = (projectId?: string, archived = false) =>
  useApiQuery<BoardRecord[]>({
    enabled: Boolean(projectId),
    placeholderData: undefined,
    queryFn: (api) =>
      archived
        ? api.get<BoardRecord[]>(`/api/v1/tasks/projects/${projectId}/boards?archived=true`)
        : fetchProjectBoards(api, projectId ?? ''),
    queryKey: archived ? projectKeys.archivedBoards(projectId ?? '') : projectKeys.boards(projectId ?? ''),
  })

export const useBoardTasks = (projectId?: string, boardId?: string) =>
  useApiQuery<BoardTasksResponse>({
    enabled: Boolean(projectId && boardId),
    placeholderData: undefined,
    queryFn: (api) => fetchBoardTasks(api, projectId ?? '', boardId ?? ''),
    queryKey: taskKeys.forBoard(projectId, boardId),
  })

const boardInvalidation = (projectId: string) => [projectKeys.boards(projectId), taskKeys.all] as const
const onBoardAdminError = (projectId: string) =>
  (error: Error, _v: unknown, { queryClient }: { queryClient: QueryClient }) =>
    refreshProjectAdministrationAfterForbidden(queryClient, projectId, error)

export const useCreateBoard = (projectId: string) =>
  useApiMutation({
    invalidate: boardInvalidation(projectId),
    mutationFn: (api, input: { name: string; iconEmoji?: string | null; copyColumnsFromBoardId?: string }) =>
      api.post<BoardRecord>(`/api/v1/tasks/projects/${projectId}/boards`, input),
    onError: onBoardAdminError(projectId),
  })

export const useUpdateBoard = (projectId: string) =>
  useApiMutation({
    invalidate: boardInvalidation(projectId),
    mutationFn: (
      api,
      { id, ...body }: {
        id: string
        name?: string
        iconEmoji?: string | null
        filter?: BoardFilter
        position?: number
        isDefault?: true
      },
    ) => api.patch<BoardRecord>(`/api/v1/tasks/projects/${projectId}/boards/${id}`, body),
    onError: onBoardAdminError(projectId),
  })

export const useRemoveBoard = (projectId: string) =>
  useApiMutation({
    invalidate: [...boardInvalidation(projectId), projectKeys.all],
    mutationFn: (api, { id, ...body }: { id: string } & RemoveBoardBody) =>
      api.post<{ ok: true }>(`/api/v1/tasks/projects/${projectId}/boards/${id}/remove`, body),
    onError: onBoardAdminError(projectId),
  })

export const useCreateColumn = (projectId: string, boardId: string) =>
  useApiMutation({
    invalidate: boardInvalidation(projectId),
    mutationFn: (api, input: { name: string; category: ColumnCategory; iconEmoji?: string | null }) =>
      api.post<BoardColumnRecord>(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns`, input),
    onError: onBoardAdminError(projectId),
  })

export const useUpdateColumn = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    scope: { id: `board-column-update:${projectId}:${boardId}` },
    mutationFn: ({ id, ...body }: {
      id: string
      name?: string
      iconEmoji?: string | null
      category?: ColumnCategory
      position?: number
      stateBindings?: { sourceId: string; externalStateId: string }[]
    }) => apiClient.patch<BoardColumnRecord>(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns/${id}`, body),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: async (updated) => {
      queryClient.setQueryData<BoardRecord[]>(projectKeys.boards(projectId), (boards) =>
        boards?.map((board) => board.id === boardId ? {
          ...board, columns: board.columns.map((column) => column.id === updated.id ? updated : column),
        } : board),
      )
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      await queryClient.invalidateQueries({ queryKey: projectKeys.boards(projectId) })
    },
  })
}

export const useDeleteColumn = (projectId: string, boardId: string) =>
  useApiMutation({
    invalidate: boardInvalidation(projectId),
    mutationFn: (api, columnId: string) =>
      api.delete<{ ok: true }>(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/columns/${columnId}`),
    onError: onBoardAdminError(projectId),
  })

export type BoardWatcherRecord = {
  id: string
  boardId: string
  kind: 'user' | 'agent'
  recipientId: string
  displayName: string
  addedByUserId: string
  createdAt: string
}

export const useBoardWatchers = (projectId?: string, boardId?: string) =>
  useApiQuery<BoardWatcherRecord[]>({
    enabled: Boolean(projectId && boardId),
    path: `/api/v1/tasks/projects/${projectId}/boards/${boardId}/watchers`,
    queryKey: projectKeys.boardWatchers(projectId ?? '', boardId ?? ''),
  })

/** The whole list is replaced at once: it is short and edited as a document. */
export const useSetBoardWatchers = (projectId: string, boardId: string) =>
  useApiMutation({
    mutationFn: (api, watchers: { kind: 'user' | 'agent'; id: string }[]) =>
      api.put<BoardWatcherRecord[]>(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/watchers`, { watchers }),
    onSuccess: (records, _v, { queryClient }) => {
      queryClient.setQueryData(projectKeys.boardWatchers(projectId, boardId), records)
    },
  })
