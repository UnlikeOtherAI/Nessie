import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

export function useAppleBusinessChannel({ teamId, enabled, onConnected }: {
  teamId?: string | undefined; enabled: boolean; onConnected: (id: string) => void
}) {
  const api = useApiClient()
  const cache = useQueryClient()
  const status = useQuery({ enabled: enabled && !!teamId, queryKey: [...customerCommsKeys.all, 'apple-business', teamId],
    queryFn: () => api.get('/api/comms/apple-business/status', z.object({ label: z.string().nullable() })) })
  const connect = useMutation({ mutationFn: () => api.post('/api/comms/apple-business/connect', {}, undefined,
    z.object({ id: z.string().uuid() })), onSuccess: async ({ id }) => {
      await cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      onConnected(id)
    } })
  return { label: status.data?.label, connect }
}
