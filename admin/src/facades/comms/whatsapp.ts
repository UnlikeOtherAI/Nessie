import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { WhatsAppConnectInputSchema, WhatsAppConnectStartSchema, WhatsAppConnectStatusSchema,
  WhatsAppConnectViewSchema, WhatsAppConnectListSchema, type WhatsAppConnectInput } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'
import type { z } from 'zod'

const ROOT = '/api/comms/whatsapp'
const KEY = [...customerCommsKeys.all, 'whatsapp'] as const
const sessionKey = (id: string | null) => [...KEY, 'session', id] as const
type ConnectionsPage = z.infer<typeof WhatsAppConnectListSchema>
export const useWhatsAppStatus = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: [...KEY, 'status'],
    queryFn: async () => WhatsAppConnectStatusSchema.parse(await api.get(`${ROOT}/status`)) })
}
export const useWhatsAppConnections = (enabled: boolean) => {
  const api = useApiClient()
  return useInfiniteQuery({ enabled, queryKey: [...KEY, 'connections'], initialPageParam: null as string | null,
    getNextPageParam: (page: ConnectionsPage) => page.nextCursor, refetchInterval: 5_000,
    queryFn: async ({ pageParam }): Promise<ConnectionsPage> => WhatsAppConnectListSchema.parse(await api.get(
      `${ROOT}/connect${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`)) })
}
export const useWhatsAppConnection = (id: string | null) => {
  const api = useApiClient()
  return useQuery({ enabled: Boolean(id), queryKey: sessionKey(id),
    queryFn: async () => WhatsAppConnectViewSchema.parse(await api.get(`${ROOT}/connect/${encodeURIComponent(id!)}`)),
    refetchInterval: query => query.state.data && ['registering', 'pending', 'uncertain'].includes(query.state.data.state)
      ? 3_000 : query.state.data?.state === 'signup' ? 3_000 : false })
}
export const useBeginWhatsAppConnection = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (input: WhatsAppConnectInput | { sessionId: string }) => {
    const response = 'sessionId' in input
      ? await api.post(`${ROOT}/connect/${encodeURIComponent(input.sessionId)}/relaunch`, {})
      : await api.post(`${ROOT}/connect`, WhatsAppConnectInputSchema.parse(input))
    return WhatsAppConnectStartSchema.parse(response)
  }, onSuccess: result => {
    cache.setQueryData(sessionKey(result.session.id), result.session)
    void cache.invalidateQueries({ queryKey: [...KEY, 'connections'] })
  }, onError: () => undefined })
}
export const useWhatsAppConnectionAction = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (input: { id: string; action: 'complete' | 'cancel' | 'resume' | 'retry' }) =>
    WhatsAppConnectViewSchema.parse(await api.post(
      `${ROOT}/connect/${encodeURIComponent(input.id)}/${input.action}`, {})),
  onSuccess: result => {
    cache.setQueryData(sessionKey(result.id), result)
    void cache.invalidateQueries({ queryKey: [...KEY, 'connections'] })
    void cache.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
  }, onError: () => undefined })
}
