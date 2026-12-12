import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  PersonColour,
  TaskDetailRecord,
  TaskPriority,
  TaskRecord as SharedTaskRecord,
  TaskStatus,
} from '@nessie/schemas'

import { iterationKeys } from '../iterations/keys'
import { taskKeys } from './keys'
import { observeProductOperation } from '../../lib/product-usage'
import { followTicketWorkAfterMove } from '../ticket-work/hooks'
import type { ApiClient } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { patchOptimisticTaskStatus, rollbackOptimisticTaskStatus, type TaskStatusReceipt } from './optimistic-task-status'

export type { TaskPriority, TaskStatus }

// The server-enforced shape (`TaskRecordSchema`, parsed on every response in
// `api/src/routes/tasks.ts`) rather than a hand-copied type, so a field the
// server adds (organizationId, agentId, parentTaskId, runId, ownerUserId,
// createdByUserId, …) reaches this client automatically instead of silently
// drifting out of the hand-written copy.
export type TaskRecord = SharedTaskRecord
export type PresentedTask = TaskDetailRecord

export type AssignableUser = {
  id: string
  displayName: string | null
  /** The colour the person chose (`person.colour`); absent or null for none. */
  colour?: PersonColour | null
}

export const useTasks = (projectId?: string) => {
  const apiClient = useApiClient()
  return useQuery<TaskRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: taskKeys.forProject(projectId),
    queryFn: () => apiClient.get(`/api/v1/tasks${projectId ? `?project=${projectId}` : ''}`),
  })
}

export const useTaskAssignees = (options?: { enabled?: boolean }) => {
  const apiClient = useApiClient()
  return useQuery<AssignableUser[]>({
    queryKey: taskKeys.assignees,
    queryFn: () => apiClient.get('/api/v1/tasks/assignees'),
    enabled: options?.enabled ?? true,
  })
}

// The ticket dialog reads one ticket through `taskKeys.presented`, which sits
// outside the `['tasks']` root on purpose (see keys.ts), so invalidating that
// root never reaches it. Every mutation of a ticket refreshes it by id too:
// otherwise a ticket reopened after a save seeds its draft from the record
// cached on the first open — without the label just added, or with the title
// just replaced, which the next save would write back.
const refreshPresentedTask = (queryClient: ReturnType<typeof useQueryClient>, id: string) => {
  void queryClient.invalidateQueries({ queryKey: taskKeys.presented(id) })
}

/**
 * The body of `POST /api/v1/tasks` (`api/src/contracts/tasks-board.ts`).
 * `labelIds` names the card's labels; `attachmentIds` links uploads made
 * before the task existed, so they become the new task's attachments.
 */
export type CreateTaskInput = {
  title: string
  purpose?: string
  detail?: string
  projectId?: string
  /** The board the card lands on; absent ⇒ the project's default board. */
  boardId?: string
  iterationId?: string
  storyPoints?: number
  priority?: TaskPriority
  dueDate?: string | null
  assigneeUserId?: string
  assigneeAgentId?: string
  labelIds?: string[]
  /** A type of the board the ticket lands on; absent is "No type". */
  typeId?: string
  /** An open epic of the board the ticket lands on. */
  parentTaskId?: string
  attachmentIds?: string[]
}

/** The body of `PATCH /api/v1/tasks/:id`, plus the id it addresses. */
export type UpdateTaskInput = {
  id: string
  title?: string
  purpose?: string | null
  detail?: string | null
  priority?: TaskPriority
  dueDate?: string | null
  archivedAt?: string | null
  /** A partial merge of custom field values; `null` clears one. */
  fieldValues?: Record<string, unknown>
  /**
   * A replace-set: the task's labels become exactly these. Send it only when
   * the set changed, or a colleague's concurrent label is undone.
   */
  labelIds?: string[]
  /** A type of the ticket's board, or `null` for "No type". Sent only when it changed. */
  typeId?: string | null
  /** An epic of the ticket's board, or `null` to take it out. Sent only when it changed. */
  parentTaskId?: string | null
  /** Uploads to link to the task as attachments. */
  attachmentIds?: string[]
}

export const useCreateTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateTaskInput) =>
      observeProductOperation('task_create', () => apiClient.post<TaskRecord>('/api/v1/tasks', input)),
    onSuccess: (_task, input) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      // A new ticket of an epic moves its progress, which its open dialog reads.
      if (input.parentTaskId) void queryClient.invalidateQueries({ queryKey: taskKeys.presented(input.parentTaskId) })
    },
  })
}

// Partial edit of a task's human-editable fields (title, excerpt, priority,
// deadline). Assignment and status keep their own endpoints — the dialog calls
// those separately.
export const useUpdateTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateTaskInput) => {
      const { id, ...fields } = input
      return apiClient.patch<TaskRecord>(`/api/v1/tasks/${id}`, fields)
    },
    onSuccess: (_task, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
    },
  })
}

export const useArchiveDoneTasks = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      projectId: string
      /** The board whose Done column was clicked; its tickets only. */
      boardId?: string
      olderThanDays?: number | null
    }) => apiClient.post<{ count: number }>('/api/v1/tasks/archive-done', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
    },
  })
}

export const useSetTaskIteration = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; iterationId: string | null }) =>
      apiClient.post<TaskRecord>(`/api/v1/tasks/${input.id}/iteration`, {
        iterationId: input.iterationId,
      }),
    onSuccess: (_task, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
    },
  })
}

export const useUpdateTaskPoints = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; storyPoints: number | null }) =>
      apiClient.patch<TaskRecord>(`/api/v1/tasks/${input.id}`, { storyPoints: input.storyPoints }),
    onSuccess: (_task, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
    },
  })
}

export const useAssignTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      id: string
      assigneeUserId?: string | null
      assigneeAgentId?: string | null
    }) =>
      apiClient.post<TaskRecord>(`/api/v1/tasks/${input.id}/assign`, {
        assigneeUserId: input.assigneeUserId ?? null,
        assigneeAgentId: input.assigneeAgentId ?? null,
      }),
    onSuccess: (_task, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    },
  })
}

// No optimistic cache patch: the board keeps a local ordered copy for instant
// feedback while dragging, and an optimistic field-only patch (no array reorder)
// would briefly fight the dropped order. We just persist and refetch.
export const useMoveTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskRecord, Error, { id: string; columnId: string; position?: number }>({
    mutationFn: (input) =>
      apiClient.post<TaskRecord>(`/api/v1/tasks/${input.id}/move`, {
        columnId: input.columnId,
        position: input.position,
      }),
    onSettled: (_task, _error, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      followTicketWorkAfterMove(queryClient, input.id)
    },
  })
}

type TransitionContext = TaskStatusReceipt[]

export const useTransitionTask = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<TaskRecord, Error, { id: string; status: TaskStatus }, TransitionContext>({
    mutationFn: (input) =>
      apiClient.post<TaskRecord>(`/api/v1/tasks/${input.id}/transition`, { status: input.status }),
    // Optimistically move the dragged card across columns so the board feels
    // instant; roll back on failure (e.g. a transition the API rejects).
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: taskKeys.all })
      return patchOptimisticTaskStatus(queryClient, input.id, input.status)
    },
    onError: (_error, _input, context) => {
      if (context) rollbackOptimisticTaskStatus(queryClient, context)
    },
    onSettled: (_task, _error, input) => {
      refreshPresentedTask(queryClient, input.id)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      followTicketWorkAfterMove(queryClient, input.id)
    },
  })
}

// The ids endpoint accepts 50 at a time. Compare may span a whole 200-ticket
// pointer; never issue an empty request or substitute a broader board query.
export const readListedTasks = async (client: ApiClient, ids: readonly string[]) => {
  const tasks: TaskRecord[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50).map(encodeURIComponent).join(',')
    tasks.push(...await client.get<TaskRecord[]>(`/api/v1/tasks?ids=${batch}`))
  }
  return tasks
}

export const useListedTasks = (taskIds: readonly string[]) => {
  const apiClient = useApiClient()
  return useQuery<TaskRecord[]>({
    queryKey: taskKeys.listed(taskIds.join(',')),
    queryFn: () => readListedTasks(apiClient, taskIds),
    enabled: taskIds.length > 0,
    staleTime: 30_000,
    refetchOnReconnect: 'always',
    refetchOnMount: 'always',
  })
}

export const useSetTicketPriority = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...change }: { id: string; priority: TaskPriority;
      expectedRevision: string; expectedPriority: TaskPriority }) =>
      apiClient.post<{ id: string; priority: TaskPriority; updatedAt: string }>(`/api/v1/tasks/${id}/priority`, change),
    onSettled: async (_result, _error, { id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: taskKeys.presented(id) }),
        queryClient.invalidateQueries({ queryKey: iterationKeys.all }),
      ])
    },
  })
}

/**
 * One task, for a card shown in a conversation.
 *
 * Read through the ordinary task endpoint, which is entitlement-gated, so a
 * ticket appearing in chat never grants anybody access to it — and somebody who
 * loses access stops seeing it without any message having to be rewritten.
 */
export const usePresentedTask = (taskId?: string) => {
  const apiClient = useApiClient()
  return useQuery<PresentedTask>({
    // Id-keyed: a second card in the same conversation must not flash the
    // previous ticket while its own load is in flight. A stale ticket could
    // otherwise be opened or rendered after the reader's access changed.
    queryKey: taskKeys.presented(taskId),
    queryFn: () => apiClient.get(`/api/v1/tasks/${taskId}`),
    enabled: Boolean(taskId),
    // A card can stay mounted in chat while its ticket is moved elsewhere.
    // Opening its link always refreshes the shared, entitlement-gated record.
    refetchOnMount: 'always',
    staleTime: 60_000,
    retry: false,
  })
}
