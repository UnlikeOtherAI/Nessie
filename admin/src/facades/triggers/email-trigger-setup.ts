import { ClientsEmailTriggerSourceSchema, EmailTriggerSetupOptionsSchema,
  EmailTriggerSetupResultSchema, EmailTriggerSetupSchema, type EmailTriggerSetup } from '@nessie/schemas'
import { agentKeys } from '../agents/keys'
import { triggerKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { dashboardKeys } from '../dashboards/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export const useEmailTriggerSetupOptions = (agentId?: string, enabled = true) =>
  useApiQuery({
    queryKey: agentKeys.emailTriggerOptions(agentId),
    enabled: enabled && Boolean(agentId),
    placeholderData: undefined,
    queryFn: (client) => client.get(`/api/v1/workflows/agents/${agentId}/email-trigger-options`, EmailTriggerSetupOptionsSchema),
  })

export const useClientsEmailTriggerSources = (agentId?: string, enabled = true) =>
  useApiQuery({
    queryKey: agentKeys.triggerSources(agentId),
    enabled: enabled && Boolean(agentId),
    placeholderData: undefined,
    queryFn: (client) => client.get(`/api/v1/workflows/agents/${agentId}/trigger-sources`, ClientsEmailTriggerSourceSchema.array()),
  })

export const useConfigureEmailTrigger = () =>
  useApiMutation({
    mutationFn: (client, { agentId, ...input }: EmailTriggerSetup & { agentId: string }) =>
      client.post(`/api/v1/workflows/agents/${agentId}/email-trigger`, EmailTriggerSetupSchema.parse(input), undefined,
        EmailTriggerSetupResultSchema),
    invalidate: [agentKeys.all, triggerKeys.all, accountKeys.all, dashboardKeys.all],
  })
