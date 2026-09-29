import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ClientsRespondingAgentRecordSchema,
  ClientsRespondingAgentSchema,
  CommsEndpointAgentCandidatesSchema,
  type ClientsRespondingAgentInput,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

/*
 * A Facebook or Instagram channel's responding agent
 * (docs/plans/2026-09-28-comms/event-triggers.md §7): the one agent whose
 * `clients.customer_message` trigger answers the channel, its mode and its
 * trigger's state. The channel's manager reads and writes it; the section
 * renders each refusal under the control that caused it, so the mutations
 * carry their own `onError`.
 */

const agentPath = (id: string) => `/api/comms/endpoints/${encodeURIComponent(id)}/agent`

const StoppedSchema = z.object({ stopped: z.boolean() })

export const useClientsRespondingAgent = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgents(id),
    queryFn: async () => ClientsRespondingAgentRecordSchema.parse(await api.get(agentPath(id))),
  })
}

export const useClientsAgentCandidates = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgentCandidates(id),
    queryFn: async () => CommsEndpointAgentCandidatesSchema.parse(await api.get(
      `/api/comms/endpoints/${encodeURIComponent(id)}/agent-candidates`,
    )),
  })
}

const useRefreshRespondingAgent = (id: string) => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgents(id) }),
      client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgentCandidates(id) }),
      // The first agent creates the channel's activity room.
      client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
    ])
  }
}

/** Choose the agent, or change its mode or instructions; also how a stopped one is turned back on. */
export const useSetClientsRespondingAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshRespondingAgent(id)
  return useMutation({
    mutationFn: async (input: ClientsRespondingAgentInput) =>
      ClientsRespondingAgentSchema.parse(await api.put(agentPath(id), input)),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useStopClientsRespondingAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshRespondingAgent(id)
  return useMutation({
    mutationFn: async () => StoppedSchema.parse(await api.delete(agentPath(id), { stop: true })),
    onSuccess: refresh,
    onError: refresh,
  })
}
