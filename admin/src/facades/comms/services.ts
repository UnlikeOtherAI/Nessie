import type { QueryClient } from '@tanstack/react-query'
import {
  COMMS_SERVICE_SETTLED_STATUSES,
  CommsConversationServiceRequestsSchema,
  CommsEndpointServicesSchema,
  type CommsEndpointServiceInputBody,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const servicesPath = (endpointId: string) => `/api/v1/comms/endpoints/${encodeURIComponent(endpointId)}/services`
const servicePath = (endpointId: string, serviceId: string) => `${servicesPath(endpointId)}/${encodeURIComponent(serviceId)}`
const OPEN_REFRESH_MS = 15_000

const refreshOnError = (endpointId: string) =>
  (_e: Error, _v: unknown, { queryClient }: { queryClient: QueryClient }) =>
    queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpointServices(endpointId) })

export const useCommsEndpointServices = (endpointId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => CommsEndpointServicesSchema.parse(await api.get(servicesPath(endpointId))),
    queryKey: customerCommsKeys.endpointServices(endpointId),
  })

export const useSetCommsEndpointService = (endpointId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpointServices(endpointId)],
    mutationFn: (api, { serviceId, input }: { serviceId: string; input: CommsEndpointServiceInputBody }) =>
      api.put(servicePath(endpointId, serviceId), input),
    onError: refreshOnError(endpointId),
  })

export const usePauseCommsEndpointService = (endpointId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpointServices(endpointId)],
    mutationFn: (api, { serviceId, paused }: { serviceId: string; paused: boolean }) =>
      api.put(`${servicePath(endpointId, serviceId)}/pause`, { paused }),
    onError: refreshOnError(endpointId),
  })

export const useRemoveCommsEndpointService = (endpointId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpointServices(endpointId)],
    mutationFn: (api, serviceId: string) => api.delete(servicePath(endpointId, serviceId), { remove: true }),
    onError: refreshOnError(endpointId),
  })

export const useCommsConversationServiceRequests = (conversationId: string) =>
  useApiQuery({
    queryFn: async (api) =>
      CommsConversationServiceRequestsSchema.parse(
        await api.get(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/service-requests`),
      ),
    queryKey: customerCommsKeys.conversationServiceRequests(conversationId),
    refetchInterval: (query) =>
      query.state.data?.requests.some((request) => !COMMS_SERVICE_SETTLED_STATUSES.includes(request.status))
        ? OPEN_REFRESH_MS
        : false,
  })
