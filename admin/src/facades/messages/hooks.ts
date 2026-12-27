import { useMutation } from '../../providers/useContentMutation'
import type { AgentConversationRecord, AgentMention } from '@nessie/schemas'
import type { MessageSearchResult, ThreadMessageRecord } from '../../lib/api-client'
import { uploadAttachment, type AttachmentRecord } from '../../lib/uploads'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { changedMessageKeys, threadKeys } from '../threads/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { cacheSentThreadMessage } from './sent-message-cache'
import { refreshThreadActivity } from '../threads/read-invalidation'
import { observeProductOperation } from '../../lib/product-usage'

export interface PendingAgentInvite {
  id: string
  name: string
}

export interface ChannelPendingAgentInvite extends PendingAgentInvite {
  channelLabel: string
  canBind: boolean
}

export interface SendMessageResponse {
  message: ThreadMessageRecord
  pendingAgentInvites: PendingAgentInvite[]
  conversationTitle?: string
}

/**
 * A conversation's stored title, written into a cached record: no longer the
 * default, and no longer a title taken from its source (`titleFrom`).
 */
export const applyConversationTitle = <Record extends {
  title: string; titleIsDefault: boolean; titleFrom?: 'sourceLabel' | 'projectName' | undefined
}>(
  cached: Record | undefined,
  title: string | undefined,
): Record | undefined => {
  if (!title || cached === undefined) return cached
  if (cached.title === title && !cached.titleIsDefault && !cached.titleFrom) return cached
  const titled = { ...cached, title, titleIsDefault: false }
  delete titled.titleFrom
  return titled
}

export interface SendMessageThreadExtras {
  channelMentionUserIds?: string[]
  ticketReference?: import('@nessie/schemas').TicketReferenceIntent
  investigation?: import('@nessie/schemas').InvestigationSelection
  pagedEvidence?: import('@nessie/schemas').PagedSearchEvidence
  wireframeContext?: import('@nessie/schemas').WireframeAuthoringContext
  kelpieDeviceId?: string
  nativeBrowserClientId?: string
  nativeBrowserInstallationId?: string
  rootMessageId?: string
  alsoSendToChannel?: boolean
  requiresConfirmation?: boolean
}

export const useSendMessage = (threadId?: string) =>
  useApiMutation<SendMessageResponse, {
    content: string
    attachmentIds?: string[]
    agentMentions?: AgentMention[]
    creditBudgetIntent?: { limitCredits: string }
    explicitGoalIntent?: true
    clientMessageId?: string
  } & SendMessageThreadExtras>({
    mutationFn: (api, input) =>
      observeProductOperation('chat_send', () =>
        api.post<SendMessageResponse>(`/api/v1/messaging/threads/${threadId}/messages`, input)),
    onSuccess: (response, _vars, { queryClient }) => {
      const targetThreadId = response.message.threadId || threadId
      cacheSentThreadMessage(queryClient, response.message)
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(targetThreadId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.replies(targetThreadId) })
      if (response.message.rootMessageId) {
        void queryClient.invalidateQueries({
          queryKey: threadKeys.message(targetThreadId, response.message.rootMessageId),
        })
      }
      // A new message can move activity across keyset page boundaries.
      refreshThreadActivity(queryClient)
      const title = response?.conversationTitle
      if (title) {
        const key = threadKeys.conversation(threadId)
        queryClient.setQueryData<AgentConversationRecord>(
          key,
          (cached) => applyConversationTitle(cached, title),
        )
        const agentId = queryClient.getQueryData<AgentConversationRecord>(key)?.agentId
        void queryClient.invalidateQueries({
          queryKey: agentId ? agentKeys.conversations(agentId) : agentKeys.all,
        })
      }
    },
  })

export const useSendMessageToThread = () =>
  useApiMutation<SendMessageResponse, {
    agentMentions?: AgentMention[]
    channelMentionUserIds?: string[]
    attachmentIds?: string[]
    clientMessageId?: string
    content: string
    nativeBrowserClientId?: string
    nativeBrowserInstallationId?: string
    kelpieDeviceId?: string
    directTextRecipientId?: string
    creditBudgetIntent?: { limitCredits: string }
    explicitGoalIntent?: true
    opening?: { agentId: string; conversation?: AgentConversationRecord }
    threadId: string
  }>({
    mutationFn: (api, input) =>
      observeProductOperation('chat_send', () => api.post<SendMessageResponse>(`/api/v1/messaging/threads/${input.threadId}/messages`, {
        agentMentions: input.agentMentions,
        ...(input.channelMentionUserIds ? { channelMentionUserIds: input.channelMentionUserIds } : {}),
        attachmentIds: input.attachmentIds,
        clientMessageId: input.clientMessageId,
        content: input.content,
        ...(input.nativeBrowserClientId ? { nativeBrowserClientId: input.nativeBrowserClientId } : {}),
        ...(input.nativeBrowserInstallationId
          ? { nativeBrowserInstallationId: input.nativeBrowserInstallationId } : {}),
        ...(input.kelpieDeviceId ? { kelpieDeviceId: input.kelpieDeviceId } : {}),
        ...(input.directTextRecipientId ? { directTextRecipientId: input.directTextRecipientId } : {}),
        ...(input.creditBudgetIntent ? { creditBudgetIntent: input.creditBudgetIntent } : {}),
        ...(input.explicitGoalIntent ? { explicitGoalIntent: true } : {}),
      })),
    onSuccess: (response, input, { queryClient }) => {
      cacheSentThreadMessage(queryClient, response.message)
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(input.threadId) })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      if (!input.opening) return
      const { agentId, conversation } = input.opening
      if (conversation) {
        queryClient.setQueryData<AgentConversationRecord>(
          threadKeys.conversation(input.threadId),
          applyConversationTitle(conversation, response.conversationTitle),
        )
      }
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })

export const useUpdateMessage = () =>
  useApiMutation<ThreadMessageRecord, { threadId: string; messageId: string; content: string }>({
    invalidate: (_message, input) => changedMessageKeys(input.threadId, input.messageId),
    mutationFn: (api, { threadId, messageId, content }) =>
      api.patch(`/api/v1/messaging/threads/${threadId}/messages/${messageId}`, { content }),
  })

export const useDeleteMessage = (threadId?: string) =>
  useApiMutation<ThreadMessageRecord, string>({
    invalidate: (_message, messageId) => changedMessageKeys(threadId, messageId),
    mutationFn: (api, messageId) => api.delete(`/api/v1/messaging/threads/${threadId}/messages/${messageId}`),
  })

export const useAddMessageReaction = (threadId?: string) =>
  useApiMutation<{ ok: boolean }, { emoji: string; messageId: string }>({
    invalidate: (_res, input) => changedMessageKeys(threadId, input.messageId),
    mutationFn: (api, input) => api.post(`/api/v1/messaging/threads/${threadId}/messages/${input.messageId}/reactions`, { emoji: input.emoji }),
  })

export const useMessageSearch = (channelId: string | undefined, query: string) => {
  const trimmed = query.trim()
  return useApiQuery<MessageSearchResult[]>({
    enabled: Boolean(channelId) && trimmed.length > 0,
    path: `/api/v1/messaging/channels/${channelId}/messages/search?query=${encodeURIComponent(trimmed)}`,
    queryKey: channelKeys.messageSearch(channelId, trimmed),
  })
}

export const useUploadAttachment = () => {
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: (file: File): Promise<AttachmentRecord> => uploadAttachment(file, token),
  })
}

export const useDiscardAttachment = () =>
  useApiMutation<null, string>({
    mutationFn: (api, attachmentId) => api.delete<null>(`/api/attachments/${attachmentId}`),
  })

export type DisclosureDuration = '10m' | 'today' | '30d' | 'forever'

export const useShareRestrictedMessage = (threadId?: string) =>
  useApiMutation<{ kind: string }, {
    expectedContent: string
    messageId: string
    kind: 'message' | 'scope'
    duration: DisclosureDuration
  }>({
    invalidate: [threadKeys.messages(threadId)],
    mutationFn: (api, input) =>
      api.post(
        `/api/v1/workflows/messages/${input.messageId}/disclosure-grants`,
        input.kind === 'message'
          ? { expectedContent: input.expectedContent, kind: input.kind }
          : { duration: input.duration, kind: input.kind },
      ),
  })
