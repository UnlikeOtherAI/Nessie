import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  COMMS_SERVICE_SETTLED_STATUSES,
  CommsConversationServiceRequestsSchema,
  CommsEndpointServicesSchema,
  type CommsEndpointServiceInputBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

/*
 * A Clients channel's services and the requests they led to
 * (docs/standards/clients-services.md → "Admin surface"). The channel's
 * manager, or an organisation owner or admin, reads and writes the services;
 * the section shows each refusal under the control that caused it, so the
 * mutations carry their own `onError`.
 */

const servicesPath = (endpointId: string) => `/api/v1/comms/endpoints/${encodeURIComponent(endpointId)}/services`
const servicePath = (endpointId: string, serviceId: string) =>
  `${servicesPath(endpointId)}/${encodeURIComponent(serviceId)}`

export const useCommsEndpointServices = (endpointId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpointServices(endpointId),
    queryFn: async () => CommsEndpointServicesSchema.parse(await api.get(servicesPath(endpointId))),
  })
}

const useRefreshServices = (endpointId: string) => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: customerCommsKeys.endpointServices(endpointId) })
}

/** Creates the service when `serviceId` is new, replaces it otherwise; every save is a new revision. */
export const useSetCommsEndpointService = (endpointId: string) => {
  const api = useApiClient()
  const refresh = useRefreshServices(endpointId)
  return useMutation({
    mutationFn: async ({ serviceId, input }: { serviceId: string; input: CommsEndpointServiceInputBody }) =>
      api.put(servicePath(endpointId, serviceId), input),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const usePauseCommsEndpointService = (endpointId: string) => {
  const api = useApiClient()
  const refresh = useRefreshServices(endpointId)
  return useMutation({
    mutationFn: async ({ serviceId, paused }: { serviceId: string; paused: boolean }) =>
      api.put(`${servicePath(endpointId, serviceId)}/pause`, { paused }),
    onSuccess: refresh,
    onError: refresh,
  })
}

export const useRemoveCommsEndpointService = (endpointId: string) => {
  const api = useApiClient()
  const refresh = useRefreshServices(endpointId)
  return useMutation({
    mutationFn: async (serviceId: string) => api.delete(servicePath(endpointId, serviceId), { remove: true }),
    onSuccess: refresh,
    onError: refresh,
  })
}

const OPEN_REFRESH_MS = 15_000

/**
 * The requests under a conversation's messages. Keyed beneath the
 * conversation, so whatever refreshes the conversation refreshes them; while
 * one is still open it is also read again every few seconds.
 */
export const useCommsConversationServiceRequests = (conversationId: string) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.conversationServiceRequests(conversationId),
    queryFn: async () => CommsConversationServiceRequestsSchema.parse(await api.get(
      `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/service-requests`,
    )),
    refetchInterval: (query) => query.state.data?.requests
      .some((request) => !COMMS_SERVICE_SETTLED_STATUSES.includes(request.status)) ? OPEN_REFRESH_MS : false,
  })
}
