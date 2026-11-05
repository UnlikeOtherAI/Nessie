import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { OutboxItemSchema, OutboxPageSchema, OutboxSummarySchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useEffect } from 'react'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

const ROOT = '/api/comms/outbox'
const KEY = ['customer-comms', 'outbox'] as const
type OutboxPage = z.infer<typeof OutboxPageSchema>
export const useOutboxSummary = () => {
  const api = useApiClient()
  return useQuery({ queryKey: [...KEY, 'summary'], refetchInterval: 15_000,
    queryFn: async () => OutboxSummarySchema.parse(await api.get(`${ROOT}/summary`)) })
}
export const useOutboxItems = (filter: { view?: string; request?: string; conversationId?: string }) => {
  const api = useApiClient()
  return useInfiniteQuery({ queryKey: [...KEY, 'list', filter], initialPageParam: null as string | null,
    getNextPageParam: (page: OutboxPage) => page.nextCursor, refetchInterval: 15_000,
    queryFn: async ({ pageParam }): Promise<OutboxPage> => {
      const params = new URLSearchParams()
      for (const [name, value] of Object.entries(filter)) if (value) params.set(name, value)
      if (pageParam) params.set('cursor', pageParam)
      return OutboxPageSchema.parse(await api.get(`${ROOT}?${params.toString()}`))
    } })
}
export const useOutboxItem = (id: string | undefined) => {
  const api = useApiClient()
  const cache = useQueryClient()
  const query = useQuery({ queryKey: [...KEY, 'item', id], enabled: Boolean(id), refetchInterval: 5000,
    queryFn: async () => OutboxItemSchema.parse(await api.get(`${ROOT}/${encodeURIComponent(id!)}`)) })
  const itemId = query.data?.id
  const status = query.data?.status
  useEffect(() => {
    if (!itemId || !status) return
    void cache.invalidateQueries({ queryKey: [...KEY, 'list'] })
    void cache.invalidateQueries({ queryKey: [...KEY, 'summary'] })
  }, [cache, itemId, status])
  return query
}
export const useOutboxAction = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (input: { id: string;
    action: 'edit' | 'send' | 'skip' | 'restore' | 'send-back' | 'retry-rewrite';
    body: unknown }) => OutboxItemSchema.parse(await api.post(`${ROOT}/${encodeURIComponent(input.id)}/${input.action}`, input.body)),
  onSuccess: item => {
    cache.setQueryData([...KEY, 'item', item.id], item)
    void cache.invalidateQueries({ queryKey: KEY })
    void cache.invalidateQueries({ queryKey: ['customer-comms', 'conversations'] })
  } })
}
