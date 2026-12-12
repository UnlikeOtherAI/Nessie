import type { BoardRecord, BoardTasksResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchProjectBoards = (
  apiClient: ApiClient,
  projectId: string,
): Promise<BoardRecord[]> => apiClient.get(`/api/v1/tasks/projects/${projectId}/boards`)

export const fetchBoardTasks = (
  apiClient: ApiClient,
  projectId: string,
  boardId: string,
): Promise<BoardTasksResponse> => apiClient.get(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/tasks`)
