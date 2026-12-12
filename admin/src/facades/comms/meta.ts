import { ApiClientError } from '@nessie/client-core'
import {
  CommsMetaConnectCompleteResponseSchema,
  CommsMetaConnectSessionSchema,
  CommsMetaConnectStartResponseSchema,
  CommsMetaStatusSchema,
  type CommsMetaConnectCompleteInput,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const endpointPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}`
const connectPath = (id: string) => `/api/v1/comms/meta/connect/${encodeURIComponent(id)}`
const RepliesSchema = z.object({
  repliesEnabled: z.boolean(),
  status: z.enum(['active', 'read_only', 'disconnected']),
})
const DisconnectedSchema = z.object({ disconnected: z.literal(true) })

export const useCommsMetaStatus = (enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => CommsMetaStatusSchema.parse(await api.get('/api/v1/comms/meta/status')),
    queryKey: customerCommsKeys.metaStatus(),
  })

export const useStartCommsMetaConnect = () =>
  useApiMutation({
    mutationFn: async (api) => CommsMetaConnectStartResponseSchema.parse(await api.post('/api/v1/comms/meta/connect', {})),
    onError: () => undefined,
  })

const retryUnlessMissing = (failures: number, error: unknown): boolean =>
  !(error instanceof ApiClientError && error.status === 404) && failures < 1

export const useCommsMetaConnectSession = (id: string | null) =>
  useApiQuery({
    enabled: Boolean(id),
    queryFn: async (api) => CommsMetaConnectSessionSchema.parse(await api.get(connectPath(id ?? ''))),
    queryKey: customerCommsKeys.metaConnectSession(id ?? ''),
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 3_000 : false),
    retry: retryUnlessMissing,
    staleTime: 0,
  })

export const useCompleteCommsMetaConnect = (id: string | null) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints()],
    mutationFn: async (api, input: CommsMetaConnectCompleteInput) =>
      CommsMetaConnectCompleteResponseSchema.parse(await api.post(`${connectPath(id ?? '')}/complete`, input)),
    onError: async (_e, _v, { queryClient }) => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.metaConnectSession(id ?? '') })
    },
  })

export const useSetCommsEndpointReplies = (id: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints()],
    mutationFn: async (api, enabled: boolean) => RepliesSchema.parse(await api.post(`${endpointPath(id)}/replies`, { enabled })),
    onError: (_e, _v, { queryClient }) => queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
  })

export const useRenameCommsEndpoint = (id: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints()],
    mutationFn: async (api, label: string) =>
      z.object({ id: z.string(), label: z.string() }).parse(await api.post(`${endpointPath(id)}/label`, { label })),
    onError: () => undefined,
  })

export const useDisconnectCommsEndpoint = (id: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints(), customerCommsKeys.endpointAgents(id)],
    mutationFn: async (api) => DisconnectedSchema.parse(await api.post(`${endpointPath(id)}/disconnect`, { confirm: true })),
    onError: () => undefined,
  })
