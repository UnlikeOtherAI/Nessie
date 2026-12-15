import type { z } from 'zod'
import type {
  ClientTaskChangeSchema,
  ClientTaskCreateSchema,
  ClientTaskReference,
  PaginationMeta,
  TaskRecord,
} from '@nessie/schemas'
import { claimError } from '../../lib/claimed-errors'
import { buildQueryString } from '../../lib/url'
import { useCrmIdentity } from '../comms-crm/records'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { clientTaskKeys } from './keys'

export type ClientTaskItem = {
  task: TaskRecord
  clientLabel: string
  history: { id: string; eventType: string; payload: Record<string, unknown>; createdAt: string }[]
}

export const clientTaskPath = (id: string) => `/comms/tasks/${encodeURIComponent(id)}`

export const useClientTaskPreview = (reference: ClientTaskReference) => {
  const identity = useCrmIdentity()
  const query = buildQueryString({
    provider: reference.provider,
    objectId: reference.objectId,
    recordId: reference.recordId,
    assignee: 'all',
    state: 'open',
    limit: 3,
  })
  return useApiQuery<{ items: ClientTaskItem[]; meta: PaginationMeta }>({
    path: `/api/v1/comms/tasks?${query}`,
    queryKey: clientTaskKeys.preview(identity, query),
  })
}

export const useClientTasks = (query: URLSearchParams, enabled = true) => {
  const identity = useCrmIdentity()
  return usePagedList<ClientTaskItem, { items: ClientTaskItem[]; meta: PaginationMeta }>({
    path: '/api/v1/comms/tasks',
    queryKey: clientTaskKeys.list(identity, ''),
    backward: 'trail',
    preferenceKey: 'client-tasks',
    enabled,
    params: Object.fromEntries(query),
    scope: `${identity}:${query}`,
    items: (data) => data.items,
    meta: (data) => data.meta,
  })
}

export const useClientTaskPeople = () => {
  const identity = useCrmIdentity()
  return useApiQuery<{ id: string; displayName: string | null }[]>({
    path: '/api/v1/comms/tasks/people',
    queryKey: clientTaskKeys.people(identity),
  })
}

export const useClientTask = (id: string) => {
  const identity = useCrmIdentity()
  return useApiQuery<ClientTaskItem>({
    enabled: Boolean(id),
    path: `/api/v1/comms/tasks/${encodeURIComponent(id)}`,
    queryKey: clientTaskKeys.detail(identity, id),
  })
}

export const useClientTaskWrite = () =>
  useApiMutation({
    invalidate: [clientTaskKeys.all, taskKeys.all],
    mutationFn: (
      api,
      input:
        | { create: z.infer<typeof ClientTaskCreateSchema> }
        | { id: string; change: z.infer<typeof ClientTaskChangeSchema> },
    ) =>
      'create' in input
        ? api.post<ClientTaskItem>('/api/v1/comms/tasks', input.create)
        : api.post<ClientTaskItem>(`/api/v1/comms/tasks/${encodeURIComponent(input.id)}`, input.change),
    onError: claimError,
  })
