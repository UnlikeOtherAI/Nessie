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
import { withQueryParams } from '../../lib/url'
import { emailSignatureKeys } from '../email-signature/keys'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { agentMailboxKeys } from './keys'

export type AgentEmailConfig = {
  available: boolean
  domain?: string
  customDomains?: boolean
  missing?: string[]
  reason?: string
}

export const useAgentEmailConfig = () =>
  useApiQuery<AgentEmailConfig>({
    path: '/api/v1/comms/agent-email/config',
    queryKey: agentMailboxKeys.config(),
    staleTime: 5 * 60_000,
  })

export const useAgentMailbox = (agentId: string | undefined) =>
  useApiQuery<AgentMailboxRecord | null>({
    enabled: Boolean(agentId),
    queryFn: async (api) => {
      try {
        return await api.get<AgentMailboxRecord>(`/api/v1/comms/agents/${agentId}/mailbox`)
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 404) return null
        throw error
      }
    },
    queryKey: agentMailboxKeys.mailbox(agentId),
  })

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
) =>
  useApiQuery<EmailMessageRecord[]>({
    enabled: Boolean(agentId && conversationId),
    path: withQueryParams(`/api/v1/comms/agents/${agentId}/mailbox/conversations/${conversationId}/messages`, { filter }),
    queryKey: agentMailboxKeys.conversation(agentId, conversationId, filter),
  })

export const useUpdateMailbox = (agentId: string | undefined) =>
  useApiMutation<AgentMailboxRecord, UpdateAgentMailboxBody>({
    invalidate: (_mailbox, body) => [
      agentMailboxKeys.mailbox(agentId),
      ...(body.signature ? [emailSignatureKeys.overview] : []),
    ],
    mutationFn: (api, body) => api.patch(`/api/v1/comms/agents/${agentId}/mailbox`, body),
  })

export const useAgentEmailSubscription = (agentId: string | undefined) =>
  useApiQuery<AgentEmailSubscriptionState>({
    enabled: Boolean(agentId),
    path: `/api/v1/comms/agents/${encodeURIComponent(agentId ?? '')}/email-subscription`,
    queryKey: agentMailboxKeys.subscription(agentId),
  })

export const useSetAgentEmailSubscription = (agentId: string | undefined) =>
  useApiMutation<AgentEmailSubscriptionState, boolean>({
    mutationFn: (api, subscribed) =>
      api.put(`/api/v1/comms/agents/${encodeURIComponent(agentId ?? '')}/email-subscription`, { subscribed }),
    onSuccess: (state, _vars, { queryClient }) => {
      queryClient.setQueryData(agentMailboxKeys.subscription(agentId), state)
    },
  })

export const useMailboxSenders = (agentId: string | undefined, enabled: boolean) =>
  useApiQuery<AgentMailboxSenders>({
    enabled: Boolean(agentId) && enabled,
    path: `/api/v1/comms/agents/${agentId}/mailbox/senders`,
    queryKey: agentMailboxKeys.senders(agentId),
  })

export const useMailboxSenderChange = (agentId: string | undefined) =>
  useApiMutation<AgentMailboxSenders, AgentMailboxSenderBody & { remove?: boolean }>({
    mutationFn: (api, { remove, ...body }) => (remove
      ? api.delete(`/api/v1/comms/agents/${agentId}/mailbox/senders`, body)
      : api.post(`/api/v1/comms/agents/${agentId}/mailbox/senders`, body)),
    onSuccess: (senders, _vars, { queryClient }) => {
      queryClient.setQueryData(agentMailboxKeys.senders(agentId), senders)
    },
  })

export type MailSearchMatch = {
  messageId: string; conversationId: string; subject: string; snippet: string; occurredAt: string
}

export const useMailboxSearch = (agentId: string | undefined, query: string) =>
  useApiQuery<{ results: MailSearchMatch[] }>({
    enabled: Boolean(agentId && query.trim()),
    path: withQueryParams(`/api/v1/comms/agents/${agentId}/mailbox/search`, { q: query }),
    queryKey: agentMailboxKeys.search(agentId, query),
  })

export type MailboxMessageAction = 'spam' | 'block' | 'restore' | 'release'

export const useMailboxFolderAction = (agentId: string | undefined) =>
  useApiMutation<{ messageId: string; folder: string }, { messageId: string; action: MailboxMessageAction }>({
    waitForInvalidation: true,
    invalidate: [agentMailboxKeys.all],
    mutationFn: (api, { messageId, action }) => api.post(`/api/v1/comms/agents/${agentId}/mailbox/messages/${messageId}/${action}`, {}),
  })
