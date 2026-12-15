import {
  TaskSetItemRecordSchema,
  TaskSetProcessorOptionSchema,
  TaskSetRecordSchema,
  type TaskSetAction,
  type TaskSetCreate,
  type TaskSetItemInput,
  type TaskSetItemRecord,
  type TaskSetItemUpdate,
  type TaskSetRecord,
  type TaskSetUpdate,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskSetKeys } from './keys'

export const useTaskSetProcessors = () =>
  useApiQuery({
    path: '/api/v1/tasks/task-sets/processors',
    queryKey: taskSetKeys.processors,
    schema: TaskSetProcessorOptionSchema.array(),
  })

export const useTaskSet = (id?: string) =>
  useApiQuery({
    enabled: Boolean(id),
    path: `/api/v1/tasks/task-sets/${id}`,
    queryKey: taskSetKeys.detail(id),
    refetchInterval: (query) => {
      const set = query.state.data
      return set && (
        ['running', 'waiting', 'importing'].includes(set.status)
        || set.currentItemId
        || set.deliveryStatus === 'pending'
      )
        ? 5_000
        : false
    },
    schema: TaskSetRecordSchema,
  })

export const useTaskSetItem = (setId: string, itemId?: string) =>
  useApiQuery({
    enabled: Boolean(itemId),
    path: `/api/v1/tasks/task-sets/${setId}/items/${itemId}`,
    queryKey: taskSetKeys.item(setId, itemId),
    schema: TaskSetItemRecordSchema,
  })

export const useCreateTaskSet = () =>
  useApiMutation<TaskSetRecord, TaskSetCreate>({
    waitForInvalidation: true,
    invalidate: [taskSetKeys.all],
    mutationFn: (api, input) => api.post('/api/v1/tasks/task-sets', input, undefined, TaskSetRecordSchema),
  })

export const useUpdateTaskSet = (id: string) =>
  useApiMutation<TaskSetRecord, TaskSetUpdate>({
    waitForInvalidation: true,
    invalidate: [taskSetKeys.all],
    mutationFn: (api, input) => api.patch(`/api/v1/tasks/task-sets/${id}`, input, undefined, TaskSetRecordSchema),
  })

export const useTaskSetAction = (id: string) =>
  useApiMutation<TaskSetRecord, TaskSetAction>({
    waitForInvalidation: true,
    invalidate: [taskSetKeys.all],
    mutationFn: (api, input) => api.post(`/api/v1/tasks/task-sets/${id}/actions`, input, undefined, TaskSetRecordSchema),
  })

export const useAddTaskSetItem = (id: string) =>
  useApiMutation<TaskSetItemRecord[], TaskSetItemInput>({
    waitForInvalidation: true,
    invalidate: [taskSetKeys.all],
    mutationFn: (api, input) => api.post(`/api/v1/tasks/task-sets/${id}/items`, { items: [input] }, undefined, TaskSetItemRecordSchema.array()),
  })

export const useUpdateTaskSetItem = (setId: string, itemId: string) =>
  useApiMutation<TaskSetItemRecord, TaskSetItemUpdate>({
    waitForInvalidation: true,
    invalidate: [taskSetKeys.all],
    mutationFn: (api, input) => api.patch(`/api/v1/tasks/task-sets/${setId}/items/${itemId}`, input, undefined, TaskSetItemRecordSchema),
  })
