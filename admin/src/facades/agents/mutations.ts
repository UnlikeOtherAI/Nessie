import { AgentRecordSchema } from '@nessie/schemas'
import type {
  AgentAvatarBackgroundColor,
  AgentMemberConversations,
  AgentAvatarStyle,
  AgentConversationRecord,
  AgentEffort,
  AgentModelTier,
  ReconcileAgentCoreDocumentBody,
  RestoreAgentCoreDocumentBodySchema,
  StoredAgentThinking,
} from '@nessie/schemas'
import type { z } from 'zod'
import type { AgentRecord, ThreadMessageRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { channelKeys } from '../channels/keys'
import { knowledgeKeys } from '../knowledge/keys'
import { cacheSentThreadMessage } from '../messages/sent-message-cache'
import { useApiMutation } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import { agentKeys } from './keys'
import { refreshAgentRecord } from './record-realtime'

type AgentModelFields = {
  contextStrategy?: 'standard' | 'agent_managed'
  defaultRunCreditCap?: string | null
  effort?: AgentEffort
  model?: string
  modelSubscriptionId?: string | null
  modelTier?: AgentModelTier
  provider?: string
  speakingStyle?: string | null
  systemPrompt?: string
  thinking?: StoredAgentThinking
  todosEnabled?: boolean
  toolPolicy?: Record<string, boolean>
  voiceName?: string | null
}

export const useReconcileAgentCoreDocument = (agentId: string) =>
  useApiMutation<void, ReconcileAgentCoreDocumentBody>({
    waitForInvalidation: true,
    invalidate: (_, { pageId }) => [agentKeys.documents(agentId), knowledgeKeys.page(pageId),
      knowledgeKeys.versions(pageId), knowledgeKeys.pagesAll],
    mutationFn: (api, input) => api.post<void>('/api/v1/agents/' + agentId + '/core-documents/reconcile', input),
    onError: (_error, _input, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: agentKeys.documents(agentId) }),
  })

export const useRestoreAgentCoreDocument = (agentId: string) =>
  useApiMutation<void, z.infer<typeof RestoreAgentCoreDocumentBodySchema>>({
    waitForInvalidation: true,
    invalidate: [agentKeys.documents(agentId)],
    mutationFn: (apiClient, input) => apiClient.post<void>(`/api/v1/agents/${agentId}/core-documents/restore`, input),
    onError: () => undefined,
  })

export const useCreateAgent = () => {
  const apiClient = useApiClient()
  return useApiMutation<
    AgentRecord,
    AgentModelFields & {
      avatarAttachmentId?: string
      executorModelSelection?: { hostId: string; modelName: string; manifestDigest: string; ownPlanForTeam?: true }
      name: string
      parentAgentId?: string
      role: string
      visibility?: AgentRecord['visibility']
    }
  >({
    mutationFn: (api, input) => api.post<AgentRecord>('/api/v1/agents', input, undefined, AgentRecordSchema),
    onSuccess: (agent, _input, { queryClient }) =>
      refreshAgentRecord(queryClient, apiClient, agent.id, {}).catch(() => undefined),
  })
}

export const useUpdateAgent = () => {
  const apiClient = useApiClient()
  return useApiMutation<
    AgentRecord,
    AgentModelFields & {
      advertisingToolChanges?: Record<string, boolean>
      agentId: string
      instructionsVersion?: true
      localInferenceBindingId?: string | null
      name?: string
      ownerUserId?: string | null
      role?: string
    }
  >({
    mutationFn: (api, { agentId, ...body }) =>
      api.put<AgentRecord>(`/api/v1/agents/${agentId}`, body, undefined, AgentRecordSchema),
    onSuccess: (agent, input, { queryClient }) => {
      if (input.systemPrompt !== undefined || input.speakingStyle !== undefined || input.instructionsVersion) {
        void queryClient.invalidateQueries({ queryKey: agentKeys.documents(agent.id), exact: true })
      }
      return refreshAgentRecord(queryClient, apiClient, agent.id, {}).catch(() => undefined)
    },
  })
}

export const useUpdateAgentAvatar = () =>
  useApiMutation<
    AgentRecord,
    { agentId: string; avatarAttachmentId: string | null; avatarBackgroundColor?: AgentAvatarBackgroundColor }
  >({
    invalidate: [agentKeys.all],
    mutationFn: (api, input) =>
      api.patch<AgentRecord>(
        `/api/v1/agents/${input.agentId}/avatar`,
        {
          avatarAttachmentId: input.avatarAttachmentId,
          ...(input.avatarBackgroundColor ? { avatarBackgroundColor: input.avatarBackgroundColor } : {}),
        },
        undefined,
        AgentRecordSchema,
      ),
  })

export const useGenerateAgentAvatar = () =>
  useApiMutation<
    { avatarAttachmentId: string; avatarBackgroundColor: AgentAvatarBackgroundColor },
    {
      agentId: string; instructions?: string; name?: string; role?: string
      style?: AgentAvatarStyle; systemPrompt?: string
    }
  >({
    mutationFn: (api, { agentId, ...body }) => api.post(`/api/v1/agents/${agentId}/avatar/generate`, body),
  })

export const useBindAgent = () =>
  useApiMutation<unknown, { agentId: string; channelId: string; triggerMessageId?: string }>({
    invalidate: [agentKeys.all],
    mutationFn: (api, input) =>
      api.post(`/api/v1/agents/${input.agentId}/bindings`, {
        channelId: input.channelId,
        ...(input.triggerMessageId ? { triggerMessageId: input.triggerMessageId } : {}),
      }),
  })

export const useUnbindAgent = () =>
  useApiMutation<unknown, { agentId: string; channelId: string }>({
    invalidate: [agentKeys.all],
    mutationFn: (api, input) => api.delete(`/api/v1/agents/${input.agentId}/bindings/${input.channelId}`),
  })

export type StartAgentConversationResult = {
  conversation: AgentConversationRecord
  message: ThreadMessageRecord | null
  reused: boolean
}

export const useStartAgentConversation = () =>
  useApiMutation<
    StartAgentConversationResult,
    { agentId: string; channelId?: string; clientMessageId?: string; message?: string; title?: string }
  >({
    mutationFn: (api, { agentId, ...body }) =>
      api.post<StartAgentConversationResult>(`/api/v1/agents/${encodeURIComponent(agentId)}/conversations`, body),
    onSuccess: (result, input, { queryClient }) => {
      // Start returns the viewer's full record. Make it available before navigating
      // so the room check keeps the open Conversations panel and its reuse notice.
      queryClient.setQueryData(threadKeys.conversation(result.conversation.id), result.conversation)
      if (result.message) cacheSentThreadMessage(queryClient, result.message)
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(input.agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })

/**
 * Opens a shared agent to the people of its team, or closes it: each may then
 * start their own one-to-one chat with it
 * (docs/standards/agent-member-conversations.md).
 */
export const useSetAgentMemberConversations = (agentId: string) =>
  useApiMutation<AgentMemberConversations, boolean>({
    invalidate: [agentKeys.all],
    mutationFn: (api, allowed) =>
      api.put(`/api/v1/agents/${encodeURIComponent(agentId)}/member-conversations`, { allowed }),
  })

export const useCloneAgent = () =>
  useApiMutation<AgentRecord, string>({
    invalidate: [agentKeys.all],
    mutationFn: (api, agentId) => api.post<AgentRecord>(`/api/v1/agents/${agentId}/clone`, undefined, undefined, AgentRecordSchema),
  })

export const useDeleteAgent = () =>
  useApiMutation<void, string>({
    waitForInvalidation: true,
    invalidate: [agentKeys.all],
    onSuccess: (_data, _agentId, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.spaces })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.rootNavigation })
    },
    mutationFn: (api, agentId) => api.delete<void>(`/api/v1/agents/${agentId}?deleteDocuments=true`),
  })
