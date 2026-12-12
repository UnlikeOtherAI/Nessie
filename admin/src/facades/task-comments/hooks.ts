import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import type { CreateTaskCommentBody, TaskCommentList, TaskCommentRecord } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useAuthSession, useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { sharedBoardKeys } from '../boards/keys'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'

export type { TaskCommentList, TaskCommentRecord }

export const TASK_COMMENTS_PAGE_SIZE = 50

const sharedCommentsPath = (shareId: string, taskId: string) =>
  `/api/v1/tasks/shared-boards/${shareId}/tickets/${taskId}/comments`

export const taskCommentsPath = (taskId: string, cursor: string | null, shareId?: string): string =>
  withQueryParams(
    shareId ? sharedCommentsPath(shareId, taskId) : `/api/v1/tasks/${taskId}/comments`,
    { cursor, limit: TASK_COMMENTS_PAGE_SIZE },
  )

export const flattenTaskComments = (
  data: InfiniteData<TaskCommentList, unknown> | undefined,
): TaskCommentRecord[] => data?.pages.flatMap((page) => page.comments) ?? []

export const useTaskComments = (taskId?: string, shareId?: string) => {
  const apiClient = useApiClient()
  const me = useOptionalAuthSession()?.me
  const query = useInfiniteQuery({
    enabled: Boolean(taskId && (!shareId || (me?.context.teamId && me.user.id))),
    queryFn: ({ pageParam }) => apiClient.get<TaskCommentList>(taskCommentsPath(taskId ?? '', pageParam, shareId)),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    queryKey: shareId
      ? [...sharedBoardKeys.detail(me?.context.teamId, me?.user.id, shareId), 'comments', taskId]
      : taskKeys.comments(taskId),
    refetchInterval: shareId ? 15_000 : false,
  })
  return {
    ...query,
    comments: flattenTaskComments(query.data),
    total: query.data?.pages[0]?.total ?? 0,
  }
}

export const useCreateTaskComment = (taskId: string) =>
  useApiMutation<TaskCommentRecord, CreateTaskCommentBody>({
    invalidate: [taskKeys.all],
    mutationFn: (api, body) => api.post(`/api/v1/tasks/${taskId}/comments`, body),
  })

export const useUpdateTaskComment = (taskId: string) =>
  useApiMutation<TaskCommentRecord, { commentId: string; body: string }>({
    invalidate: [taskKeys.all],
    mutationFn: (api, { commentId, body }) => api.patch(`/api/v1/tasks/${taskId}/comments/${commentId}`, { body }),
  })

export const useDeleteTaskComment = (taskId: string) =>
  useApiMutation<null, string>({
    invalidate: [taskKeys.all],
    mutationFn: (api, commentId) => api.delete<null>(`/api/v1/tasks/${taskId}/comments/${commentId}`),
  })

export const usePostSharedComment = (shareId: string, taskId: string) => {
  const { me } = useAuthSession()
  return useApiMutation<{ id: string }, string>({
    mutationFn: (api, body) => api.post(sharedCommentsPath(shareId, taskId), { body }),
    onSettled: (_data, _error, _vars, { queryClient }) => queryClient.invalidateQueries({
      queryKey: sharedBoardKeys.detail(me?.context.teamId, me?.user.id, shareId),
    }),
  })
}
