import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  RemoveBoardBody,
  BoardColumnRecord,
  BoardFilter,
  BoardRecord,
  BoardStyle,
  BoardTasksResponse,
  ColumnCategory,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { projectKeys } from '../projects/keys'
import { refreshProjectAdministrationAfterForbidden } from '../projects/administration'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'

/**
 * A project's boards. One read (`GET /api/projects/:id/boards`) serves the
 * board tab, project settings, the Overview work section and the navigation
 * prewarm — boards are small and always wanted together, and a per-board read
 * would make the switcher wait on a second round trip to draw its own tabs.
 */

export type { BoardColumnRecord, BoardFilter, BoardRecord, BoardStyle, ColumnCategory }
export type { BoardTaskRecord, BoardTasksResponse } from '@nessie/schemas'

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchProjectBoards = (
  apiClient: ApiClient,
  projectId: string,
): Promise<BoardRecord[]> => apiClient.get(`/api/projects/${projectId}/boards`)

export const useProjectBoards = (projectId?: string, archived = false) => {
  const apiClient = useApiClient()
  const queryKey = archived ? projectKeys.archivedBoards(projectId ?? '') : projectKeys.boards(projectId ?? '')
  const active = useLayerRead(queryKey, Boolean(projectId))
  return useQuery<BoardRecord[]>({
    // Only this project's own cached boards may render under its route.
    placeholderData: undefined,
    queryKey,
    queryFn: () => archived
      ? apiClient.get<BoardRecord[]>(`/api/projects/${projectId}/boards?archived=true`)
      : fetchProjectBoards(apiClient, projectId ?? ''),
    enabled: active,
  })
}

export const fetchBoardTasks = (
  apiClient: ApiClient,
  projectId: string,
  boardId: string,
): Promise<BoardTasksResponse> => apiClient.get(`/api/projects/${projectId}/boards/${boardId}/tasks`)

export const useBoardTasks = (projectId?: string, boardId?: string) => {
  const apiClient = useApiClient()
  const queryKey = taskKeys.forBoard(projectId, boardId)
  const active = useLayerRead(queryKey, Boolean(projectId && boardId))
  return useQuery<BoardTasksResponse>({
    // A sibling board's cards are not placeholders for this board's work.
    placeholderData: undefined,
    queryKey,
    queryFn: () => fetchBoardTasks(apiClient, projectId ?? '', boardId ?? ''),
    enabled: active,
  })
}

const invalidateBoards = (
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
) => {
  void queryClient.invalidateQueries({ queryKey: projectKeys.boards(projectId) })
  void queryClient.invalidateQueries({ queryKey: taskKeys.all })
}

export const useCreateBoard = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      name: string
      iconEmoji?: string | null
      style?: BoardStyle
      copyColumnsFromBoardId?: string
    }) => apiClient.post<BoardRecord>(`/api/projects/${projectId}/boards`, input),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => invalidateBoards(queryClient, projectId),
  })
}

export const useUpdateBoard = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      id: string
      name?: string
      // `null` clears it, back to the shared board icon, so `undefined` and
      // `null` have to stay distinguishable all the way to the request body.
      iconEmoji?: string | null
      style?: BoardStyle
      filter?: BoardFilter
      position?: number
      isDefault?: true
    }) => {
      const { id, ...body } = input
      return apiClient.patch<BoardRecord>(
        `/api/projects/${projectId}/boards/${id}`,
        body,
      )
    },
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => invalidateBoards(queryClient, projectId),
  })
}

export const useRemoveBoard = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string } & RemoveBoardBody) => {
      const { id, ...body } = input
      return apiClient.post<{ ok: true }>(`/api/projects/${projectId}/boards/${id}/remove`, body)
    },
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => {
      invalidateBoards(queryClient, projectId)
      void queryClient.invalidateQueries({ queryKey: projectKeys.all })
    },
  })
}

export const useCreateColumn = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; category: ColumnCategory; iconEmoji?: string | null }) =>
      apiClient.post<BoardColumnRecord>(
        `/api/projects/${projectId}/boards/${boardId}/columns`,
        input,
      ),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => invalidateBoards(queryClient, projectId),
  })
}

export const useUpdateColumn = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    scope: { id: `board-column-update:${projectId}:${boardId}` },
    mutationFn: (input: {
      id: string
      name?: string
      iconEmoji?: string | null
      category?: ColumnCategory
      position?: number
      stateBindings?: { sourceId: string; externalStateId: string }[]
    }) => {
      const { id, ...body } = input
      return apiClient.patch<BoardColumnRecord>(
        `/api/projects/${projectId}/boards/${boardId}/columns/${id}`,
        body,
      )
    },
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

export const useDeleteColumn = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (columnId: string) =>
      apiClient.delete<{ ok: true }>(
        `/api/projects/${projectId}/boards/${boardId}/columns/${columnId}`,
      ),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => invalidateBoards(queryClient, projectId),
  })
}

export type BoardWatcherRecord = {
  id: string
  boardId: string
  kind: 'user' | 'agent'
  recipientId: string
  displayName: string
  addedByUserId: string
  createdAt: string
}

export const useBoardWatchers = (projectId?: string, boardId?: string) => {
  const apiClient = useApiClient()
  return useQuery<BoardWatcherRecord[]>({
    queryKey: projectKeys.boardWatchers(projectId ?? '', boardId ?? ''),
    queryFn: () =>
      apiClient.get(`/api/projects/${projectId}/boards/${boardId}/watchers`),
    enabled: Boolean(projectId && boardId),
  })
}

/** The whole list is replaced at once: it is short and edited as a document. */
export const useSetBoardWatchers = (projectId: string, boardId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (watchers: { kind: 'user' | 'agent'; id: string }[]) =>
      apiClient.put<BoardWatcherRecord[]>(
        `/api/projects/${projectId}/boards/${boardId}/watchers`,
        { watchers },
      ),
    onSuccess: (records) => {
      queryClient.setQueryData(projectKeys.boardWatchers(projectId, boardId), records)
    },
  })
}
