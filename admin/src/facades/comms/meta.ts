import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { ApiClientError } from '@nessie/client-core'
import {
  CommsMetaConnectCompleteResponseSchema,
  CommsMetaConnectSessionSchema,
  CommsMetaConnectStartResponseSchema,
  CommsMetaStatusSchema,
  type CommsMetaConnectCompleteInput,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

/*
 * Facebook Page and Instagram channels: connecting, the replies switch and
 * disconnecting (docs/plans/2026-09-28-comms/meta-channels.md §7). Every
 * mutation declares its own `onError` because each screen shows its refusal
 * beside the control that caused it; the admin's toast floor would otherwise
 * say the same thing a second time.
 */

const endpointPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}`
const connectPath = (id: string) => `/api/v1/comms/meta/connect/${encodeURIComponent(id)}`

const RepliesSchema = z.object({
  repliesEnabled: z.boolean(),
  status: z.enum(['active', 'read_only', 'disconnected']),
})
const DisconnectedSchema = z.object({ disconnected: z.literal(true) })

export const useCommsMetaStatus = (enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.metaStatus(),
    queryFn: async () => CommsMetaStatusSchema.parse(await api.get('/api/v1/comms/meta/status')),
  })
}

export const useStartCommsMetaConnect = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: async () => CommsMetaConnectStartResponseSchema.parse(
      await api.post('/api/v1/comms/meta/connect', {}),
    ),
    onError: () => undefined,
  })
}

/** Somebody else's session and an unknown id are both 404: never worth asking twice. */
const retryUnlessMissing = (failures: number, error: unknown): boolean =>
  !(error instanceof ApiClientError && error.status === 404) && failures < 1

export const useCommsMetaConnectSession = (id: string | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: customerCommsKeys.metaConnectSession(id ?? ''),
    queryFn: async () => CommsMetaConnectSessionSchema.parse(await api.get(connectPath(id ?? ''))),
    // Facebook hands the person back to Nessie's callback, which may finish in
    // another tab or while a phone's browser is in front: the attempt is read
    // again every three seconds until it leaves `pending`, and never after.
    refetchInterval: (query) => query.state.data?.status === 'pending' ? 3_000 : false,
    retry: retryUnlessMissing,
    staleTime: 0,
  })
}

export const useCompleteCommsMetaConnect = (id: string | null) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: CommsMetaConnectCompleteInput) => CommsMetaConnectCompleteResponseSchema.parse(
      await api.post(`${connectPath(id ?? '')}/complete`, input),
    ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: customerCommsKeys.metaConnectSession(id ?? '') })
    },
  })
}

export const useSetCommsEndpointReplies = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
  return useMutation({
    mutationFn: async (enabled: boolean) => RepliesSchema.parse(
      await api.post(`${endpointPath(id)}/replies`, { enabled }),
    ),
    onSuccess: refresh,
    onError: refresh,
  })
}

/** Rename a channel; one on an IMAP/SMTP mailbox takes its mailbox's name with it. */
export const useRenameCommsEndpoint = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (label: string) => z.object({ id: z.string(), label: z.string() }).parse(
      await api.post(`${endpointPath(id)}/label`, { label }),
    ),
    onSuccess: () => client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
    // The rename dialog is this mutation's failure surface.
    onError: () => undefined,
  })
}

export const useDisconnectCommsEndpoint = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async () => DisconnectedSchema.parse(
      await api.post(`${endpointPath(id)}/disconnect`, { confirm: true }),
    ),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: customerCommsKeys.endpoints() }),
        client.invalidateQueries({ queryKey: customerCommsKeys.endpointAgents(id) }),
      ])
    },
    onError: () => undefined,
  })
}
