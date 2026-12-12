import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { agentKeys } from '../agents/keys'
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
    queryKey: agentKeys.managedRunSources(scope.generation, agentId),
    queryFn: async () => ManagedRunSourceSchema.array().parse(await api.get(`/api/v1/workflows/agents/${agentId}/managed-run-sources`)),
    enabled,
    gcTime: 0,
    retry: false,
  })
}
