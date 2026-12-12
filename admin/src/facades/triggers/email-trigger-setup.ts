import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ClientsEmailTriggerSourceSchema, EmailTriggerSetupOptionsSchema,
  EmailTriggerSetupResultSchema, EmailTriggerSetupSchema, type EmailTriggerSetup } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentKeys } from '../agents/keys'
import { triggerKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { dashboardKeys } from '../dashboards/keys'

export const useEmailTriggerSetupOptions = (agentId?: string, enabled = true) => {
  const client = useApiClient()
  return useQuery({ queryKey: agentKeys.emailTriggerOptions(agentId), enabled: enabled && Boolean(agentId),
    placeholderData: undefined,
    queryFn: () => client.get(`/api/v1/workflows/agents/${agentId}/email-trigger-options`, EmailTriggerSetupOptionsSchema) })
}

export const useClientsEmailTriggerSources = (agentId?: string, enabled = true) => {
  const client = useApiClient()
  return useQuery({ queryKey: agentKeys.triggerSources(agentId), enabled: enabled && Boolean(agentId),
    placeholderData: undefined,
    queryFn: () => client.get(`/api/v1/workflows/agents/${agentId}/trigger-sources`, ClientsEmailTriggerSourceSchema.array()) })
}

export const useConfigureEmailTrigger = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ agentId, ...input }: EmailTriggerSetup & { agentId: string }) =>
      client.post(`/api/v1/workflows/agents/${agentId}/email-trigger`, EmailTriggerSetupSchema.parse(input), undefined,
        EmailTriggerSetupResultSchema),
    onSuccess: () => {
      for (const queryKey of [agentKeys.all, triggerKeys.all, accountKeys.all, dashboardKeys.all]) {
        void cache.invalidateQueries({ queryKey })
      }
    },
  })
}
