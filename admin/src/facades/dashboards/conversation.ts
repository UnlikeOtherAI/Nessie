import { AgentTriggerRecordSchema, ChannelDirectoryEntrySchema } from '@nessie/schemas'
import { z } from 'zod'
import { useApiQuery } from '../shared/api-hooks'
import { dashboardKeys } from './keys'

const ConversationSchema = z.object({
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
  agentId: z.string().uuid(),
})

/** The ensure is idempotent; the channel is read through its ordinary entitlement boundary. */
export const useDashboardConversation = (dashboardId: string) =>
  useApiQuery({
    queryKey: dashboardKeys.conversation(dashboardId),
    queryFn: async (client) => {
      const conversation = await client.post(
        `/api/v1/integrations/dashboards/${dashboardId}/conversation`, {}, undefined, ConversationSchema,
      )
      const entry = await client.get(`/api/v1/messaging/channels/${conversation.channelId}`, ChannelDirectoryEntrySchema)
      if (entry.access !== 'full') throw new Error('Dashboard conversation is unavailable')
      return { ...conversation, channel: entry.channel }
    },
    // Another dashboard's conversation cannot provide this dashboard's access.
    placeholderData: (previous, query) => query?.queryKey[1] === dashboardId ? previous : undefined,
    staleTime: 60_000,
    retry: false,
  })

export const useDashboardTriggers = (dashboardId?: string) =>
  useApiQuery({
    enabled: Boolean(dashboardId),
    queryKey: dashboardKeys.triggers(dashboardId),
    queryFn: (client) => client.get(`/api/v1/integrations/dashboards/${dashboardId}/triggers`, AgentTriggerRecordSchema.array()),
    placeholderData: (previous, query) => query?.queryKey[1] === dashboardId ? previous : undefined,
  })
