import { useInfiniteQuery,
  useQueryClient,
  type InfiniteData, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  CreateTaskCommentBody,
  TaskCommentList,
  TaskCommentRecord,
} from '@nessie/schemas'
import { useAuthSession, useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { sharedBoardKeys } from '../boards/keys'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type { TaskCommentList, TaskCommentRecord }

/** One page of the route's keyset; the section asks for 50 at a time. */
export const TASK_COMMENTS_PAGE_SIZE = 50

const sharedCommentsPath = (shareId: string, taskId: string) =>
  `/api/v1/tasks/shared-boards/${shareId}/tickets/${taskId}/comments`

export const taskCommentsPath = (taskId: string, cursor: string | null, shareId?: string): string => {
  const search = new URLSearchParams({ limit: String(TASK_COMMENTS_PAGE_SIZE) })
  if (cursor) search.set('cursor', cursor)
  const path = shareId ? sharedCommentsPath(shareId, taskId) : `/api/v1/tasks/${taskId}/comments`
  return `${path}?${search.toString()}`
}

/**
 * Every loaded comment in the order the route pages them (oldest first):
 * page one, then each page `nextCursor` fetched after it.
 */
export const flattenTaskComments = (
  data: InfiniteData<TaskCommentList, unknown> | undefined,
): TaskCommentRecord[] => data?.pages.flatMap((page) => page.comments) ?? []

/**
 * A ticket's comments. No `placeholderData`: comment bodies are the previous
 * ticket's private discussion, so a new ticket loads empty first rather than
 * replaying them under its own title (the checklist's reasoning in
 * `facades/tasks/hooks.ts`).
 */
export const useTaskComments = (taskId?: string, shareId?: string) => {
  const apiClient = useApiClient()
  const me = useOptionalAuthSession()?.me
  const query = useInfiniteQuery({
    queryKey: shareId
      ? [...sharedBoardKeys.detail(me?.context.teamId, me?.user.id, shareId), 'comments', taskId]
      : taskKeys.comments(taskId),
    refetchInterval: shareId ? 15_000 : false,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiClient.get<TaskCommentList>(taskCommentsPath(taskId ?? '', pageParam, shareId)),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: Boolean(taskId && (!shareId || (me?.context.teamId && me.user.id))),
  })
  const firstPage = query.data?.pages[0]
  return {
    ...query,
    comments: flattenTaskComments(query.data),
    /** Live (not deleted) comments on the ticket, whether loaded or not. */
    total: firstPage?.total ?? 0,
  }
}

const invalidateActivity = (queryClient: ReturnType<typeof useQueryClient>) => {
  // `comments` and `attachments` nest under the root, and the card's
  // `commentCount` / `attachmentCount` live on the board lists beside them,
  // so one invalidate reaches all three.
  void queryClient.invalidateQueries({ queryKey: taskKeys.all })
}

export const useCreateTaskComment = (taskId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskCommentRecord, Error, CreateTaskCommentBody>({
    mutationFn: (body) => apiClient.post<TaskCommentRecord>(`/api/v1/tasks/${taskId}/comments`, body),
    onSuccess: () => invalidateActivity(queryClient),
  })
}

export const useUpdateTaskComment = (taskId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskCommentRecord, Error, { commentId: string; body: string }>({
    mutationFn: ({ commentId, body }) =>
      apiClient.patch<TaskCommentRecord>(`/api/v1/tasks/${taskId}/comments/${commentId}`, { body }),
    onSuccess: () => invalidateActivity(queryClient),
  })
}

export const useDeleteTaskComment = (taskId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<null, Error, string>({
    mutationFn: (commentId) =>
      apiClient.delete<null>(`/api/v1/tasks/${taskId}/comments/${commentId}`),
    onSuccess: () => invalidateActivity(queryClient),
  })
}

export const usePostSharedComment = (shareId: string, taskId: string) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  return useMutation({
    mutationFn: (body: string) => api.post<{ id: string }>(sharedCommentsPath(shareId, taskId), { body }),
    onSettled: () => cache.invalidateQueries({
      queryKey: sharedBoardKeys.detail(me?.context.teamId, me?.user.id, shareId),
    }),
  })
}
