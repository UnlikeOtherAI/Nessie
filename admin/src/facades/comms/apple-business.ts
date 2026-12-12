import { z } from 'zod'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

export function useAppleBusinessChannel({ teamId, enabled, onConnected }: {
  teamId?: string | undefined
  enabled: boolean
  onConnected: (id: string) => void
}) {
  const status = useApiQuery({
    enabled: enabled && Boolean(teamId),
    queryFn: (api) => api.get('/api/v1/comms/apple-business/status', z.object({ label: z.string().nullable() })),
    queryKey: customerCommsKeys.appleBusiness(teamId),
  })
  const connect = useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.all],
    mutationFn: (api) => api.post('/api/v1/comms/apple-business/connect', {}, undefined, z.object({ id: z.string().uuid() })),
    onSuccess: ({ id }) => { onConnected(id) },
  })
  return { label: status.data?.label, connect }
}
