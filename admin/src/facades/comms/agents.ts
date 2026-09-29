import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ClientsCommentAgentRecordSchema,
  ClientsCommentAgentSchema,
  ClientsRespondingAgentRecordSchema,
  ClientsRespondingAgentSchema,
  CommsEndpointAgentCandidatesSchema,
  type ClientsCommentAgentInput,
  type ClientsRespondingAgentInput,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

/*
 * A Facebook or Instagram channel's agents
 * (docs/plans/2026-09-28-comms/event-triggers.md §7–§8): the responding agent,
 * whose `clients.customer_message` trigger answers the channel's customers,
 * and the comment agent, whose `social.page_comment` trigger answers its
 * public comments — each with its mode and its trigger's state. The channel's
 * manager reads and writes them; the page renders each refusal under the
 * control that caused it, so the mutations carry their own `onError`.
 */

const endpointPath = (id: string, segment: string) => `/api/comms/endpoints/${encodeURIComponent(id)}/${segment}`

const StoppedSchema = z.object({ stopped: z.boolean() })

export const useClientsRespondingAgent = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgents(id),
    queryFn: async () => ClientsRespondingAgentRecordSchema.parse(await api.get(endpointPath(id, 'agent'))),
  })
}

export const useClientsAgentCandidates = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointAgentCandidates(id),
    queryFn: async () => CommsEndpointAgentCandidatesSchema.parse(await api.get(endpointPath(id, 'agent-candidates'))),
  })
}

/** Everything one of the channel's agents is read from, after a change to it. */
const useRefresh = (keys: ReadonlyArray<readonly unknown[]>) => {
  const client = useQueryClient()
  return async () => {
    await Promise.all([
      ...keys.map((queryKey) => client.invalidateQueries({ queryKey })),
      // The first agent creates the channel's activity room.
      client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
    ])
  }
}

const useRefreshRespondingAgent = (id: string) =>
  useRefresh([customerCommsKeys.endpointAgents(id), customerCommsKeys.endpointAgentCandidates(id)])

/** Choose the agent, or change its mode or instructions; also how a stopped one is turned back on. */
export const useSetClientsRespondingAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshRespondingAgent(id)
  return useMutation({
    mutationFn: async (input: ClientsRespondingAgentInput) =>
      ClientsRespondingAgentSchema.parse(await api.put(endpointPath(id, 'agent'), input)),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useStopClientsRespondingAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshRespondingAgent(id)
  return useMutation({
    mutationFn: async () => StoppedSchema.parse(await api.delete(endpointPath(id, 'agent'), { stop: true })),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useClientsCommentAgent = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointCommentAgent(id),
    queryFn: async () => ClientsCommentAgentRecordSchema.parse(await api.get(endpointPath(id, 'comment-agent'))),
  })
}

export const useClientsCommentAgentCandidates = (id: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointCommentAgentCandidates(id),
    queryFn: async () =>
      CommsEndpointAgentCandidatesSchema.parse(await api.get(endpointPath(id, 'comment-agent-candidates'))),
  })
}

const useRefreshCommentAgent = (id: string) =>
  useRefresh([customerCommsKeys.endpointCommentAgent(id), customerCommsKeys.endpointCommentAgentCandidates(id)])

/** Put an agent on the channel's comments, or change its mode or instructions, or turn it back on. */
export const useSetClientsCommentAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshCommentAgent(id)
  return useMutation({
    mutationFn: async (input: ClientsCommentAgentInput) =>
      ClientsCommentAgentSchema.parse(await api.put(endpointPath(id, 'comment-agent'), input)),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useStopClientsCommentAgent = (id: string) => {
  const api = useApiClient()
  const refresh = useRefreshCommentAgent(id)
  return useMutation({
    mutationFn: async () => StoppedSchema.parse(await api.delete(endpointPath(id, 'comment-agent'), { stop: true })),
    onSuccess: refresh,
    onError: refresh,
  })
}
