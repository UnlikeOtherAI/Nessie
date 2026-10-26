import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { z } from 'zod'
import type { ClientTaskCreateSchema, ClientTaskChangeSchema, TaskRecord, PaginationMeta } from '@nessie/schemas'
import { usePagedList } from '../pagination/usePagedList'
import { clientTaskKeys } from './client-task-keys'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { claimError } from '../../lib/claimed-errors'
import { useCrmIdentity } from '../comms-crm/records'

export type ClientTaskItem = { task: TaskRecord; clientLabel: string;
  history: { id: string; eventType: string; payload: Record<string, unknown>; createdAt: string }[] }
export const clientTaskPath = (id: string) => `/comms/tasks/${encodeURIComponent(id)}`
export const useClientTasks = (query: URLSearchParams, enabled = true) => {
  const identity = useCrmIdentity()
  return usePagedList<ClientTaskItem, { items: ClientTaskItem[]; meta: PaginationMeta }>({
    path: '/api/comms/tasks', queryKey: clientTaskKeys.list(identity, ''),
    backward: 'trail', preferenceKey: 'client-tasks', enabled,
    params: Object.fromEntries(query), scope: `${identity}:${query}`,
    items: data => data.items, meta: data => data.meta,
  })
}
export const useClientTaskPeople = () => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({ queryKey: clientTaskKeys.people(identity),
    queryFn: () => api.get<{ id: string; displayName: string | null }[]>('/api/comms/tasks/people') })
}
export const useClientTask = (id: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({ queryKey: clientTaskKeys.detail(identity, id), enabled: Boolean(id),
    queryFn: () => api.get<ClientTaskItem>(`/api/comms/tasks/${encodeURIComponent(id)}`) })
}
export const useClientTaskWrite = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ onError: claimError, mutationFn: (input:
    { create: z.infer<typeof ClientTaskCreateSchema> }
    | { id: string; change: z.infer<typeof ClientTaskChangeSchema> }) =>
    'create' in input ? api.post<ClientTaskItem>('/api/comms/tasks', input.create)
      : api.post<ClientTaskItem>(`/api/comms/tasks/${encodeURIComponent(input.id)}`, input.change),
  onSuccess: () => { void cache.invalidateQueries({ queryKey: clientTaskKeys.all })
    void cache.invalidateQueries({ queryKey: taskKeys.all }) } })
}
