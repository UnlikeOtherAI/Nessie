import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { ApiClientError } from '@nessie/client-core'
import type {
  AgentEmailSubscriptionState,
  AgentMailboxFilter,
  AgentMailboxRecord,
  AgentMailboxSenderBody,
  AgentMailboxSenders,
  EmailConversationRecord,
  EmailMessageRecord,
  UpdateAgentMailboxBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { emailSignatureKeys } from '../email-signature/keys'
import { usePagedList } from '../pagination/usePagedList'
import { agentMailboxKeys } from './keys'

/**
 * The hosted mailbox surface. Every read is entitlement-scoped server-side by
 * the shared agent-visibility predicate, so these hooks pass an agent id and
 * nothing else — no ambient project/team narrowing.
 */

export type AgentEmailConfig = {
  available: boolean
  domain?: string
  customDomains?: boolean
  /** Organisation-management: exactly which variables the deployment is missing. */
  missing?: string[]
  reason?: string
}

export const useAgentEmailConfig = () => {
  const apiClient = useApiClient()
  return useQuery<AgentEmailConfig>({
    queryFn: () => apiClient.get('/api/v1/comms/agent-email/config'),
    queryKey: agentMailboxKeys.config(),
    staleTime: 5 * 60_000,
  })
}

/**
 * The agent's mailbox. Every agent a person can use has one: the server
 * allocates its address on this read the first time. Null means this person
 * cannot read it, or email is not available on this server.
 */
export const useAgentMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<AgentMailboxRecord | null>({
    enabled: Boolean(agentId),
    queryFn: async () => {
      try {
        return await apiClient.get<AgentMailboxRecord>(`/api/v1/comms/agents/${agentId}/mailbox`)
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 404) return null
        throw error
      }
    },
    queryKey: agentMailboxKeys.mailbox(agentId),
  })
}

export const useMailboxConversations = (agentId: string | undefined, filter: AgentMailboxFilter) =>
  usePagedList<EmailConversationRecord>({
    preferenceKey: 'agent-mailbox-conversations',
    enabled: Boolean(agentId),
    path: `/api/v1/comms/agents/${agentId}/mailbox/conversations`,
    params: { filter },
    queryKey: agentMailboxKeys.conversations(agentId, filter),
    scope: agentId,
  })

export const useMailboxConversation = (
  agentId: string | undefined,
  conversationId: string | undefined,
  filter: AgentMailboxFilter = 'inbox',
) => {
  const apiClient = useApiClient()
  return useQuery<EmailMessageRecord[]>({
    enabled: Boolean(agentId && conversationId),
    queryFn: () =>
      apiClient.get(
        `/api/v1/comms/agents/${agentId}/mailbox/conversations/${conversationId}/messages?${new URLSearchParams({ filter })}`,
      ),
    queryKey: agentMailboxKeys.conversation(agentId, conversationId, filter),
  })
}

export const useUpdateMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateAgentMailboxBody) =>
      apiClient.patch<AgentMailboxRecord>(`/api/v1/comms/agents/${agentId}/mailbox`, body),
    onSuccess: (_mailbox, body) => {
      void queryClient.invalidateQueries({ queryKey: agentMailboxKeys.mailbox(agentId) })
      if (body.signature) void queryClient.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
}

/**
 * The reader's own switch for an agent's emails to the people who asked for
 * them (docs/standards/agent-email-subscribers.md): whether it is on, and why
 * it cannot be when the agent may not send them.
 */
export const useAgentEmailSubscription = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<AgentEmailSubscriptionState>({
    enabled: Boolean(agentId),
    queryFn: () => apiClient.get(`/api/v1/comms/agents/${encodeURIComponent(agentId ?? '')}/email-subscription`),
    queryKey: agentMailboxKeys.subscription(agentId),
  })
}

/** Switch the agent's emails on or off for the reader alone; saved on press. */
export const useSetAgentEmailSubscription = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (subscribed: boolean) => apiClient.put<AgentEmailSubscriptionState>(
      `/api/v1/comms/agents/${encodeURIComponent(agentId ?? '')}/email-subscription`, { subscribed }),
    onSuccess: (state) => { queryClient.setQueryData(agentMailboxKeys.subscription(agentId), state) },
  })
}

/** Who may email the agent besides its team, and who never may (managers only). */
export const useMailboxSenders = (agentId: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<AgentMailboxSenders>({
    enabled: Boolean(agentId) && enabled,
    queryFn: () => apiClient.get(`/api/v1/comms/agents/${agentId}/mailbox/senders`),
    queryKey: agentMailboxKeys.senders(agentId),
  })
}

export const useMailboxSenderChange = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ remove, ...body }: AgentMailboxSenderBody & { remove?: boolean }) => remove
      ? apiClient.delete<AgentMailboxSenders>(`/api/v1/comms/agents/${agentId}/mailbox/senders`, body)
      : apiClient.post<AgentMailboxSenders>(`/api/v1/comms/agents/${agentId}/mailbox/senders`, body),
    onSuccess: (senders) => { queryClient.setQueryData(agentMailboxKeys.senders(agentId), senders) },
  })
}

export type MailSearchMatch = {
  messageId: string; conversationId: string; subject: string; snippet: string; occurredAt: string
}

export const useMailboxSearch = (agentId: string | undefined, query: string) => {
  const apiClient = useApiClient()
  return useQuery<{ results: MailSearchMatch[] }>({
    enabled: Boolean(agentId && query.trim()),
    queryFn: () => apiClient.get(`/api/v1/comms/agents/${agentId}/mailbox/search?${new URLSearchParams({ q: query })}`),
    queryKey: agentMailboxKeys.search(agentId, query),
  })
}

/** What a manager can do with a received message, by the folder it sits in. */
export type MailboxMessageAction = 'spam' | 'block' | 'restore' | 'release'

export const useMailboxFolderAction = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ messageId, action }: { messageId: string; action: MailboxMessageAction }) =>
      apiClient.post<{ messageId: string; folder: string }>(
        `/api/v1/comms/agents/${agentId}/mailbox/messages/${messageId}/${action}`, {},
      ),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: agentMailboxKeys.all }) },
  })
}
