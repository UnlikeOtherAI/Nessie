import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { z } from 'zod'
import type { ClientTaskCreateSchema, ClientTaskChangeSchema, TaskRecord } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from '../comms-crm/records'

export type ClientTaskItem = { task: TaskRecord; clientLabel: string;
  history: { id: string; eventType: string; payload: Record<string, unknown>; createdAt: string }[] }
export const clientTaskPath = (id: string) => `/comms/tasks/${encodeURIComponent(id)}`
export const useClientTasks = (query: URLSearchParams) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({ queryKey: ['client-tasks', identity, query.toString()],
    queryFn: () => api.get<{ items: ClientTaskItem[]; truncated: boolean }>(`/api/comms/tasks?${query}`) })
}
export const useClientTaskPeople = () => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({ queryKey: ['client-task-people', identity],
    queryFn: () => api.get<{ id: string; displayName: string | null }[]>('/api/comms/tasks/people') })
}
export const useClientTask = (id: string) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery({ queryKey: ['client-tasks', identity, 'detail', id], enabled: Boolean(id),
    queryFn: () => api.get<ClientTaskItem>(`/api/comms/tasks/${encodeURIComponent(id)}`) })
}
export const useClientTaskWrite = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: (input:
    { create: z.infer<typeof ClientTaskCreateSchema> } | { id: string; change: z.infer<typeof ClientTaskChangeSchema> }) =>
    'create' in input ? api.post<ClientTaskItem>('/api/comms/tasks', input.create)
      : api.post<ClientTaskItem>(`/api/comms/tasks/${encodeURIComponent(input.id)}`, input.change),
  onSuccess: () => { void cache.invalidateQueries({ queryKey: ['client-tasks'] })
    void cache.invalidateQueries({ queryKey: ['tasks'] }) } })
}
