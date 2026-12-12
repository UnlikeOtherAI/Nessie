import { z } from 'zod'
import { agentKeys } from '../agents/keys'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiQuery } from '../shared/api-hooks'

export const ManagedRunSourceSchema = z.object({
  kind: z.enum(['crmWatch', 'ownerSms', 'guestBooking', 'agentEmail']),
  href: z.string().regex(/^\/(?:comms\/records\/deepcrm\/|admin\/(?:teams|agents)\/)/),
})
export type ManagedRunSource = z.infer<typeof ManagedRunSourceSchema>

export const useManagedRunSources = (agentId: string, enabled: boolean) => {
  const scope = useTeamContentContext()
  return useApiQuery({
    queryKey: agentKeys.managedRunSources(scope.generation, agentId),
    queryFn: async (api) => ManagedRunSourceSchema.array().parse(await api.get(`/api/v1/workflows/agents/${agentId}/managed-run-sources`)),
    enabled,
    gcTime: 0,
    retry: false,
  })
}
