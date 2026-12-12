import type { QueryClient } from '@tanstack/react-query'
import {
  AgentClientsChannelsSchema,
  CommsAccountActivitySchema,
  CommsAgentModeSchema,
  CommsEndpointAgentCandidatesSchema,
  CommsEndpointAgentsSchema,
  type CommsAgentMode,
} from '@nessie/schemas'
import { z } from 'zod'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const agentsPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}/agents`
const SetAgentResponseSchema = z.object({ agentId: z.string().uuid(), mode: CommsAgentModeSchema })
const RemovedSchema = z.object({ removed: z.literal(true) })

const endpointAgentKeys = (id: string) => [
  customerCommsKeys.endpointAgents(id),
  customerCommsKeys.endpointAgentCandidates(id),
  customerCommsKeys.agentChannelLists,
  customerCommsKeys.endpoints(),
] as const

const invalidateAll = (id: string) =>
  async (_e: Error, _v: unknown, { queryClient }: { queryClient: QueryClient }) => {
    await Promise.all(endpointAgentKeys(id).map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  }

export const useCommsEndpointAgents = (id: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => CommsEndpointAgentsSchema.parse(await api.get(agentsPath(id))),
    queryKey: customerCommsKeys.endpointAgents(id),
  })

export const useCommsEndpointAgentCandidates = (id: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: async (api) =>
      CommsEndpointAgentCandidatesSchema.parse(await api.get(`/api/v1/comms/endpoints/${encodeURIComponent(id)}/agent-candidates`)),
    queryKey: customerCommsKeys.endpointAgentCandidates(id),
  })

export const useSetCommsEndpointAgent = (id: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: endpointAgentKeys(id),
    mutationFn: async (
      api,
      { agentId, mode, questionChannelId, instructions }: {
        agentId: string
        mode: CommsAgentMode
        questionChannelId?: string | null
        instructions?: string
      },
    ) =>
      SetAgentResponseSchema.parse(
        await api.put(`${agentsPath(id)}/${encodeURIComponent(agentId)}`, {
          mode,
          ...(questionChannelId !== undefined ? { questionChannelId } : {}),
          ...(instructions !== undefined ? { instructions } : {}),
        }),
      ),
    onError: invalidateAll(id),
  })

export const useRemoveCommsEndpointAgent = (id: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: endpointAgentKeys(id),
    mutationFn: async (api, agentId: string) =>
      RemovedSchema.parse(await api.delete(`${agentsPath(id)}/${encodeURIComponent(agentId)}`, { remove: true })),
    onError: invalidateAll(id),
  })

export const useAgentClientsChannels = (agentId: string) => {
  const { me } = useAuthSession()
  return useApiQuery({
    queryFn: async (api) =>
      AgentClientsChannelsSchema.parse(await api.get(`/api/v1/comms/agents/${encodeURIComponent(agentId)}/clients-channels`)),
    queryKey: customerCommsKeys.agentChannels(agentId, me?.context.teamId ?? null),
  })
}

export const useCommsAccountActivity = (id: string | undefined, threadId: string | null) =>
  useApiQuery({
    enabled: Boolean(id),
    queryFn: async (api) =>
      CommsAccountActivitySchema.parse(
        await api.get(withQueryParams(`/api/v1/comms/endpoints/${encodeURIComponent(id!)}/activity`, { thread: threadId })),
      ),
    queryKey: customerCommsKeys.accountActivity(id, threadId),
  })
