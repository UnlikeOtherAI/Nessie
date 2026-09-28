import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { commsKeys } from './keys'

export type CommsView = 'mine' | 'unassigned' | 'all'
export type CommsState = 'needs_reply' | 'waiting_on_customer' | 'snoozed' | 'resolved' | 'closed'

export type CommsConversation = {
  id: string
  topic: string
  endpointId: string
  customerLabel: string | null
  state: CommsState
  assignedUserId: string | null
  assignedUserLabel: string | null
  latestMessageAt: string | null
  oldestNeedsReplyAt: string | null
  revision: number
}

export type CommsMessage = {
  id: string
  kind: 'inbound' | 'outbound' | 'note'
  body: string
  occurredAt: string
  authorLabel: string
  deliveryState?: string | null
}

export type CommsEndpoint = {
  id: string
  label: string
  address: string
  provider: string
  teamId: string
  canRead: boolean
  canReply: boolean
  canSync: boolean
  historyComplete: boolean
  status: string
  health: string
}

export type AvailableCommsMailbox = {
  id: string
  label: string
  address: string
  teamId: string
}

export type CommsDetail = {
  conversation: CommsConversation & {
    permissions: {
      canRead: boolean
      canNote: boolean
      canClaim: boolean
      canAssign: boolean
      canUpdateState: boolean
      canReply: boolean
    }
    sendFenceRevision: number
  }
  messages: CommsMessage[]
}

export type CommsAssignee = { id: string; displayName: string }

export const useCommsEndpoints = () => {
  const api = useApiClient()
  return useQuery({
    queryKey: commsKeys.endpoints(),
    queryFn: () => api.get<{ endpoints: CommsEndpoint[]; availableMailboxes: AvailableCommsMailbox[] }>(
      '/api/comms/endpoints',
    ),
  })
}

export const useSyncCommsEndpoint = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/comms/endpoints/${encodeURIComponent(id)}/sync`, { history: false }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: commsKeys.all }),
      ])
    },
  })
}

export const useCommsConversations = (filters: Record<string, string>) => {
  const api = useApiClient()
  return useQuery({
    queryKey: commsKeys.conversations(filters),
    queryFn: () => api.get<{ conversations: CommsConversation[]; nextCursor?: string }>(
      `/api/comms/conversations?${new URLSearchParams(filters)}`,
    ),
  })
}

export const useCommsConversation = (id: string | undefined) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: commsKeys.conversation(id ?? ''),
    queryFn: () => api.get<CommsDetail>(`/api/comms/conversations/${encodeURIComponent(id ?? '')}`),
  })
}

export const useCommsAssignees = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id && enabled),
    queryKey: commsKeys.assignees(id ?? ''),
    queryFn: () => api.get<{ assignees: CommsAssignee[] }>(
      `/api/comms/assignees?conversationId=${encodeURIComponent(id ?? '')}`,
    ),
  })
}

export const useCommsMutation = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: commsKeys.conversation(id) }),
      client.invalidateQueries({ queryKey: commsKeys.all }),
    ])
  }
  const base = `/api/comms/conversations/${encodeURIComponent(id)}`
  return {
    note: useMutation({
      mutationFn: (body: string) => api.post(`${base}/notes`, { body }),
      onSuccess: refresh,
    }),
    claim: useMutation({
      mutationFn: (expectedRevision: number) => api.post(`${base}/claim`, { expectedRevision }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { expectedRevision: number; state?: CommsState; assignedUserId?: string | null }) =>
        api.patch(base, input),
      onSuccess: refresh,
    }),
  }
}
