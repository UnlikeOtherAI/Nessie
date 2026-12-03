import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

export const ManagedRunSourceSchema = z.object({
  kind: z.enum(['crmWatch', 'ownerSms', 'guestBooking', 'agentEmail']),
  href: z.string().regex(/^\/(?:comms\/records\/deepcrm\/|admin\/(?:teams|agents)\/)/),
})
export type ManagedRunSource = z.infer<typeof ManagedRunSourceSchema>

export const useManagedRunSources = (agentId: string, enabled: boolean) => {
  const api = useApiClient()
  const scope = useTeamContentContext()
  return useQuery({
    queryKey: ['agents', 'managed-run-sources', scope.generation, agentId],
    queryFn: async () => ManagedRunSourceSchema.array().parse(await api.get(`/api/agents/${agentId}/managed-run-sources`)),
    enabled,
    gcTime: 0,
    retry: false,
  })
}
