import { useInfiniteQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

type Audience = 'personal' | 'team'
const number = z.object({
  id: z.string().uuid(),
  endpointId: z.string().uuid(),
  revision: z.number().int(),
  label: z.string(),
  address: z.string(),
})
const cursor = z.object({ id: z.string().uuid(), at: z.string().datetime() })
const threads = z.object({
  address: z.string(),
  next: cursor.nullable(),
  items: z.array(z.object({
    id: z.string().uuid(),
    channelId: z.string().uuid(),
    title: z.string().nullable(),
    updatedAt: z.string().datetime(),
  })),
})

export const useClientsSmsNumbers = (audience: Audience, enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery({
    enabled: enabled && Boolean(me?.user.id && me.context.teamId),
    queryFn: (api) => api.get(`/api/v1/comms/sms/numbers?audience=${audience}`, z.array(number)),
    queryKey: customerCommsKeys.smsNumbers(me?.user.id, me?.context.teamId, audience),
  })
}

export const useClientsSmsConnection = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.all],
    mutationFn: async (api, choice: { audience: Audience; id: string; revision: number }) =>
      z.object({ endpointId: z.string().uuid() }).parse(await api.post('/api/v1/comms/sms/connect', choice)),
  })

export const usePersonalSmsThreads = (endpointId: string) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.personalSms(me?.user.id, me?.context.teamId, endpointId),
    enabled: Boolean(me?.user.id && me.context.teamId),
    initialPageParam: null as z.infer<typeof cursor> | null,
    queryFn: ({ pageParam }) =>
      api.get(
        withQueryParams(`/api/v1/comms/sms/numbers/${encodeURIComponent(endpointId)}/messages`, pageParam ?? undefined),
        threads,
      ),
    getNextPageParam: (page) => page.next,
  })
}
