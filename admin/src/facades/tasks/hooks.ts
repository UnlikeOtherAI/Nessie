import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  PersonColour,
  TaskDetailRecord,
  TaskPriority,
  TaskRecord as SharedTaskRecord,
  TaskStatus,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { observeProductOperation } from '../../lib/product-usage'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { iterationKeys } from '../iterations/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { followTicketWorkAfterMove } from '../ticket-work/hooks'
import { taskKeys } from './keys'
import {
  patchOptimisticTaskStatus,
  rollbackOptimisticTaskStatus,
  type TaskStatusReceipt,
} from './optimistic-task-status'

export type { TaskPriority, TaskStatus }
export type TaskRecord = SharedTaskRecord
export type PresentedTask = TaskDetailRecord

export type AssignableUser = {
  id: string
  displayName: string | null
  colour?: PersonColour | null
}

export type CreateTaskInput = {
  title: string
  purpose?: string
  detail?: string
  projectId?: string
  boardId?: string
  iterationId?: string
  storyPoints?: number
  priority?: TaskPriority
  dueDate?: string | null
  assigneeUserId?: string
  assigneeAgentId?: string
  labelIds?: string[]
  typeId?: string
  parentTaskId?: string
  attachmentIds?: string[]
}

export type UpdateTaskInput = {
  id: string
  title?: string
  purpose?: string | null
  detail?: string | null
  priority?: TaskPriority
  dueDate?: string | null
  archivedAt?: string | null
  fieldValues?: Record<string, unknown>
  labelIds?: string[]
  typeId?: string | null
  parentTaskId?: string | null
  attachmentIds?: string[]
}

const taskWithIterations = (_d: unknown, input: { id: string }) =>
  [taskKeys.presented(input.id), taskKeys.all, iterationKeys.all] as const

const settleTaskMove = (queryClient: QueryClient, id: string) => {
  void queryClient.invalidateQueries({ queryKey: taskKeys.presented(id) })
  void queryClient.invalidateQueries({ queryKey: taskKeys.all })
  followTicketWorkAfterMove(queryClient, id)
}

export const useTasks = (projectId?: string) =>
  useApiQuery<TaskRecord[]>({
    keepPrevious: true,
    path: withQueryParams('/api/v1/tasks', { project: projectId }),
    queryKey: taskKeys.forProject(projectId),
  })

export const useTaskAssignees = (options?: { enabled?: boolean }) =>
  useApiQuery<AssignableUser[]>({
    enabled: options?.enabled ?? true,
    path: '/api/v1/tasks/assignees',
    queryKey: taskKeys.assignees,
  })

export const useCreateTask = () =>
  useApiMutation({
    mutationFn: (api, input: CreateTaskInput) =>
      observeProductOperation('task_create', () => api.post<TaskRecord>('/api/v1/tasks', input)),
    invalidate: (_task, input) =>
      input.parentTaskId ? [taskKeys.all, taskKeys.presented(input.parentTaskId)] : [taskKeys.all],
  })

export const useUpdateTask = () =>
  useApiMutation<TaskRecord, UpdateTaskInput>({
    mutationFn: (api, { id, ...fields }) => api.patch(`/api/v1/tasks/${id}`, fields),
    invalidate: taskWithIterations,
  })

export const useArchiveDoneTasks = () =>
  useApiMutation({
    invalidate: [taskKeys.all, iterationKeys.all],
    mutationFn: (api, input: { projectId: string; boardId?: string; olderThanDays?: number | null }) =>
      api.post<{ count: number }>('/api/v1/tasks/archive-done', input),
  })

export const useSetTaskIteration = () =>
  useApiMutation<TaskRecord, { id: string; iterationId: string | null }>({
    mutationFn: (api, input) =>
      api.post(`/api/v1/tasks/${input.id}/iteration`, { iterationId: input.iterationId }),
    invalidate: taskWithIterations,
  })

export const useUpdateTaskPoints = () =>
  useApiMutation<TaskRecord, { id: string; storyPoints: number | null }>({
    mutationFn: (api, input) =>
      api.patch(`/api/v1/tasks/${input.id}`, { storyPoints: input.storyPoints }),
    invalidate: taskWithIterations,
  })

export const useAssignTask = () =>
  useApiMutation({
    mutationFn: (api, input: { id: string; assigneeUserId?: string | null; assigneeAgentId?: string | null }) =>
      api.post<TaskRecord>(`/api/v1/tasks/${input.id}/assign`, {
        assigneeUserId: input.assigneeUserId ?? null,
        assigneeAgentId: input.assigneeAgentId ?? null,
      }),
    invalidate: (_d, input) => [taskKeys.presented(input.id), taskKeys.all],
  })

export const useMoveTask = () =>
  useApiMutation<TaskRecord, { id: string; columnId: string; position?: number }>({
    mutationFn: (api, input) =>
      api.post<TaskRecord>(`/api/v1/tasks/${input.id}/move`, { columnId: input.columnId, position: input.position }),
    onSettled: (_task, _error, input, { queryClient }) => settleTaskMove(queryClient, input.id),
  })

export const useTransitionTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskRecord, Error, { id: string; status: TaskStatus }, TaskStatusReceipt[]>({
    mutationFn: (input) =>
      apiClient.post<TaskRecord>(`/api/v1/tasks/${input.id}/transition`, { status: input.status }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.all })
      return patchOptimisticTaskStatus(queryClient, input.id, input.status)
    },
    onError: (_error, _input, context) => {
      if (context) rollbackOptimisticTaskStatus(queryClient, context)
    },
    onSettled: (_task, _error, input) => settleTaskMove(queryClient, input.id),
  })
}

export const readListedTasks = async (client: ApiClient, ids: readonly string[]) => {
  const tasks: TaskRecord[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50).map(encodeURIComponent).join(',')
    tasks.push(...await client.get<TaskRecord[]>(`/api/v1/tasks?ids=${batch}`))
  }
  return tasks
}

export const useListedTasks = (taskIds: readonly string[]) =>
  useApiQuery<TaskRecord[]>({
    enabled: taskIds.length > 0,
    queryFn: (api) => readListedTasks(api, taskIds),
    queryKey: taskKeys.listed(taskIds.join(',')),
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
    staleTime: 30_000,
  })

export const useSetTicketPriority = () =>
  useApiMutation({
    mutationFn: (
      api,
      { id, ...change }: {
        id: string
        priority: TaskPriority
        expectedRevision: string
        expectedPriority: TaskPriority
      },
    ) => api.post<{ id: string; priority: TaskPriority; updatedAt: string }>(`/api/v1/tasks/${id}/priority`, change),
    onSettled: async (_result, _error, { id }, { queryClient }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: taskKeys.presented(id) }),
        queryClient.invalidateQueries({ queryKey: iterationKeys.all }),
      ])
    },
  })

export const usePresentedTask = (taskId?: string) =>
  useApiQuery<PresentedTask>({
    enabled: Boolean(taskId),
    path: `/api/v1/tasks/${taskId}`,
    queryKey: taskKeys.presented(taskId),
    refetchOnMount: 'always',
    retry: false,
    // ProjectView stays mounted when the ticket closes. Reopening changes
    // the key, so refetchOnMount alone cannot renew the access decision.
    staleTime: 0,
  })
