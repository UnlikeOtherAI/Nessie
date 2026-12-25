import {
  TaskDependenciesRecordSchema,
  parseTicketReference,
  type AddTaskDependenciesBody,
  type TaskDependenciesRecord,
  type TaskRecord,
} from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'

import { withQueryParams } from '../../lib/url'
import type { ApiClient } from '../../lib/api-client'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from './keys'

const path = (taskId: string) => `/api/v1/tasks/${taskId}/dependencies`

/** What a ticket waits for, and what waits for it (docs/standards/ticket-numbers-and-dependencies.md). */
export const useTaskDependencies = (taskId: string) =>
  useApiQuery<TaskDependenciesRecord>({
    queryFn: async (api) => TaskDependenciesRecordSchema.parse(await api.get(path(taskId))),
    queryKey: taskKeys.dependencies(taskId),
  })

type DependencyWrite = { taskId: string; projectId: string | null }

/** The answer is the ticket's own list; the other ticket's, the boards' counts and the history are read again. */
const settle = (queryClient: QueryClient, value: TaskDependenciesRecord, input: DependencyWrite, others: string[]) => {
  queryClient.setQueryData(taskKeys.dependencies(input.taskId), value)
  for (const other of others) void queryClient.invalidateQueries({ queryKey: taskKeys.dependencies(other) })
  void queryClient.invalidateQueries({ queryKey: taskKeys.history(input.taskId) })
  void queryClient.invalidateQueries({ queryKey: taskKeys.forProject() })
  if (input.projectId) void queryClient.invalidateQueries({ queryKey: taskKeys.forProject(input.projectId) })
}

export const useAddTaskDependencies = () =>
  useApiMutation({
    mutationFn: async (api, { taskId, dependsOnTaskIds }: DependencyWrite & AddTaskDependenciesBody) =>
      TaskDependenciesRecordSchema.parse(await api.post(path(taskId), { dependsOnTaskIds })),
    onSuccess: (value, input, { queryClient }) => settle(queryClient, value, input, input.dependsOnTaskIds),
  })

export const useRemoveTaskDependency = () =>
  useApiMutation({
    mutationFn: async (api, { taskId, dependsOnTaskId }: DependencyWrite & { dependsOnTaskId: string }) =>
      TaskDependenciesRecordSchema.parse(await api.delete(`${path(taskId)}/${dependsOnTaskId}`)),
    onSuccess: (value, input, { queryClient }) => settle(queryClient, value, input, [input.dependsOnTaskId]),
  })

/** The one ticket with exactly this key ("ERP-42"), as the reader may read it; null when there is none. */
export const findTicketByKey = async (api: ApiClient, key: string): Promise<TaskRecord | null> => {
  const reference = parseTicketReference(key)
  if (!reference?.abbreviation) return null
  const wanted = `${reference.abbreviation}-${reference.number}`
  const found = await api.get<TaskRecord[]>(withQueryParams('/api/v1/tasks/search', { query: wanted, limit: 25 }))
  return found.find((ticket) => ticket.key === wanted) ?? null
}
