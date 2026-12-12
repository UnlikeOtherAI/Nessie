import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  AgentClientsChannelsSchema,
  CommsAccountActivitySchema,
  CommsAgentModeSchema,
  CommsEndpointAgentCandidatesSchema,
  CommsEndpointAgentsSchema,
  type CommsAgentMode,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { customerCommsKeys } from './keys'

/*
 * Which agents answer a Facebook or Instagram channel, and in which role
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2). The channel's
 * manager reads and writes these; the section renders each refusal under the
 * row that caused it, so the mutations carry their own `onError`.
 */

const agentsPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}/agents`

const SetAgentResponseSchema = z.object({ agentId: z.string().uuid(), mode: CommsAgentModeSchema })
const RemovedSchema = z.object({ removed: z.literal(true) })

export const useCommsEndpointAgents = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgents(id),
    queryFn: async () => CommsEndpointAgentsSchema.parse(await api.get(agentsPath(id))),
  })
}

export const useCommsEndpointAgentCandidates = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgentCandidates(id),
    queryFn: async () => CommsEndpointAgentCandidatesSchema.parse(await api.get(
      `/api/v1/comms/endpoints/${encodeURIComponent(id)}/agent-candidates`,
    )),
  })
}

const useRefreshEndpointAgents = (id: string) => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgents(id) }),
      client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgentCandidates(id) }),
      // An agent's page lists the channels it is on.
      client.invalidateQueries({ queryKey: customerCommsKeys.agentChannelLists }),
      // The first agent creates the channel's activity room.
      client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
    ])
  }
}

export const useSetCommsEndpointAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshEndpointAgents(id)
  return useMutation({
    mutationFn: async ({ agentId, mode, questionChannelId, instructions }: {
      agentId: string; mode: CommsAgentMode; questionChannelId?: string | null
      /** Omitted keeps the saved instructions; an empty string removes them. */
      instructions?: string
    }) => SetAgentResponseSchema.parse(await api.put(`${agentsPath(id)}/${encodeURIComponent(agentId)}`, {
      mode, ...(questionChannelId !== undefined ? { questionChannelId } : {}),
      ...(instructions !== undefined ? { instructions } : {}),
    })),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useRemoveCommsEndpointAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshEndpointAgents(id)
  return useMutation({
    mutationFn: async (agentId: string) => RemovedSchema.parse(
      await api.delete(`${agentsPath(id)}/${encodeURIComponent(agentId)}`, { remove: true }),
    ),
    onSuccess: refresh,
    onError: refresh,
  })
}

/** The Clients channels one agent is on in the selected team, for its Access tab. */
export const useAgentClientsChannels = (agentId: string) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  return useQuery({
    queryKey: customerCommsKeys.agentChannels(agentId, me?.context.teamId ?? null),
    queryFn: async () => AgentClientsChannelsSchema.parse(await api.get(
      `/api/v1/comms/agents/${encodeURIComponent(agentId)}/clients-channels`,
    )),
  })
}

export const useCommsAccountActivity = (id: string | undefined, threadId: string | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: customerCommsKeys.accountActivity(id, threadId),
    queryFn: async () => {
      const query = threadId ? `?thread=${encodeURIComponent(threadId)}` : ''
      return CommsAccountActivitySchema.parse(await api.get(`/api/v1/comms/endpoints/${encodeURIComponent(id!)}/activity${query}`))
    },
  })
}
