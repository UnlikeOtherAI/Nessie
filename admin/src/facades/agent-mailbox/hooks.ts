import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { ApiClientError } from '@nessie/client-core'
import type {
  AgentMailboxRecord,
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
    queryFn: () => apiClient.get('/api/agent-email/config'),
    queryKey: agentMailboxKeys.config(),
    staleTime: 5 * 60_000,
  })
}

export const useAgentMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<AgentMailboxRecord | null>({
    enabled: Boolean(agentId),
    queryFn: async () => {
      try {
        return await apiClient.get<AgentMailboxRecord>(`/api/agents/${agentId}/mailbox`)
      } catch (error) {
        // No mailbox is a legitimate steady state, not an error to surface.
        if (error instanceof ApiClientError && error.status === 404) return null
        throw error
      }
    },
    queryKey: agentMailboxKeys.mailbox(agentId),
  })
}

export const useMailboxConversations = (agentId: string | undefined, filter: 'inbox' | 'sent' | 'spam') =>
  usePagedList<EmailConversationRecord>({
    preferenceKey: 'agent-mailbox-conversations',
    enabled: Boolean(agentId),
    path: `/api/agents/${agentId}/mailbox/conversations`,
    params: { filter },
    queryKey: agentMailboxKeys.conversations(agentId, filter),
    scope: agentId,
  })

export const useMailboxConversation = (
  agentId: string | undefined,
  conversationId: string | undefined,
  filter: 'inbox' | 'sent' | 'spam' = 'inbox',
) => {
  const apiClient = useApiClient()
  return useQuery<EmailMessageRecord[]>({
    enabled: Boolean(agentId && conversationId),
    queryFn: () =>
      apiClient.get(
        `/api/agents/${agentId}/mailbox/conversations/${conversationId}/messages?${new URLSearchParams({ filter })}`,
      ),
    queryKey: agentMailboxKeys.conversation(agentId, conversationId, filter),
  })
}

export const useCreateMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { localPart?: string }) =>
      apiClient.post<AgentMailboxRecord>(`/api/agents/${agentId}/mailbox`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentMailboxKeys.mailbox(agentId) })
      void queryClient.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
}

export const useUpdateMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateAgentMailboxBody) =>
      apiClient.patch<AgentMailboxRecord>(`/api/agents/${agentId}/mailbox`, body),
    onSuccess: (_mailbox, body) => {
      void queryClient.invalidateQueries({ queryKey: agentMailboxKeys.mailbox(agentId) })
      if (body.signature) void queryClient.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
}

export const useDeleteMailbox = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiClient.delete(`/api/agents/${agentId}/mailbox`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentMailboxKeys.mailbox(agentId) })
      void queryClient.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
}

export type AgentMailboxOptions = {
  available: boolean; canManage: boolean; proposedAddress: string | null; reason?: string
}

export const useAgentMailboxOptions = (agentId: string, localPart?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<AgentMailboxOptions>({
    enabled,
    queryFn: () => apiClient.get(`/api/agents/${agentId}/mailbox/options${
      localPart ? `?${new URLSearchParams({ localPart })}` : ''
    }`),
    queryKey: agentMailboxKeys.options(agentId, localPart),
  })
}

export type MailSearchMatch = {
  messageId: string; conversationId: string; subject: string; snippet: string; occurredAt: string; score: number
}

export const useMailboxSearch = (agentId: string | undefined, query: string) => {
  const apiClient = useApiClient()
  return useQuery<{ results: MailSearchMatch[] }>({
    enabled: Boolean(agentId && query.trim()),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/mailbox/search?${new URLSearchParams({ q: query })}`),
    queryKey: agentMailboxKeys.search(agentId, query),
  })
}

export const useMailboxFolderAction = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ messageId, action }: { messageId: string; action: 'spam' | 'restore' }) =>
      apiClient.post<{ messageId: string; folder: 'spam' | 'inbox' }>(
        `/api/agents/${agentId}/mailbox/messages/${messageId}/${action}`, {},
      ),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: agentMailboxKeys.all }) },
  })
}
