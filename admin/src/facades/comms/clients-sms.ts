import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

type Audience = 'personal' | 'team'
const number = z.object({ id: z.string().uuid(), endpointId: z.string().uuid(), revision: z.number().int(),
  label: z.string(), address: z.string() })
const cursor = z.object({ id: z.string().uuid(), at: z.string().datetime() })
const threads = z.object({ address: z.string(), next: cursor.nullable(), items: z.array(z.object({
  id: z.string().uuid(), channelId: z.string().uuid(), title: z.string().nullable(),
    updatedAt: z.string().datetime() })) })

export const useClientsSmsNumbers = (audience: Audience, enabled = true) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useQuery({ queryKey: [...customerCommsKeys.all, 'sms-numbers', me?.user.id, me?.context.teamId, audience],
    enabled: enabled && Boolean(me?.user.id && me.context.teamId),
    queryFn: () => api.get('/api/comms/sms/numbers?audience=' + audience, z.array(number)) })
}

export const useClientsSmsConnection = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (choice: { audience: Audience; id: string; revision: number }) =>
    z.object({ endpointId: z.string().uuid() }).parse(await api.post('/api/comms/sms/connect', choice)),
    onSuccess: () => cache.invalidateQueries({ queryKey: customerCommsKeys.all }) })
}

export const usePersonalSmsThreads = (endpointId: string) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useInfiniteQuery({ queryKey: [...customerCommsKeys.all, 'personal-sms', me?.user.id, me?.context.teamId, endpointId],
    enabled: Boolean(me?.user.id && me.context.teamId), initialPageParam: null as z.infer<typeof cursor> | null,
    queryFn: ({ pageParam }) => api.get('/api/comms/sms/numbers/' + encodeURIComponent(endpointId) + '/messages'
      + (pageParam ? '?' + new URLSearchParams(pageParam) : ''), threads),
    getNextPageParam: page => page.next })
}
