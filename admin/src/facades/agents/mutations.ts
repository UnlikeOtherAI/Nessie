import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { cacheSentThreadMessage } from '../messages/sent-message-cache'
import { AgentRecordSchema } from '@nessie/schemas'
import type {
  AgentAvatarStyle,
  AgentEffort,
  AgentModelTier,
  AgentAvatarBackgroundColor,
  AgentConversationRecord,
  RestoreAgentCoreDocumentBodySchema,
  StoredAgentThinking,
} from '@nessie/schemas'
import type { z } from 'zod'
import type { AgentRecord, ThreadMessageRecord } from '../../lib/api-client'
import { agentKeys } from './keys'
import { refreshAgentRecord } from './record-realtime'
import { knowledgeKeys } from '../knowledge/keys'
import { channelKeys } from '../channels/keys'
import { threadKeys } from '../threads/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useRestoreAgentCoreDocument = (agentId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: z.infer<typeof RestoreAgentCoreDocumentBodySchema>) =>
      apiClient.post<void>(`/api/agents/${agentId}/core-documents/restore`, input),
    onError: () => undefined, // The restore action owns its inline error.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentKeys.documents(agentId) }),
  })
}

export const useCreateAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      avatarAttachmentId?: string
      effort?: AgentEffort
      contextStrategy?: 'standard' | 'agent_managed'
      executorModelSelection?: { hostId: string; modelName: string; manifestDigest: string }
      model?: string
      /**
       * The tier of the organisation's models the agent runs on. Sent instead
       * of a `provider`/`model` pair, which only a person's own model carries.
       */
      modelTier?: AgentModelTier
      /** Thinking on the tier, relative to it: `quick`, `deep`, or `null` for Standard. */
      thinking?: StoredAgentThinking
      /**
       * Which linked personal subscription a `subscription/<key>` model spends.
       * `null` — the value a Ledger model sends — leaves the agent on the
       * deployment's own credits. Sent explicitly because two accounts at one
       * provider are indistinguishable from (provider, model) alone.
       */
      modelSubscriptionId?: string | null
      name: string
      parentAgentId?: string
      provider?: string
      role: string
      defaultRunCreditCap?: string | null
      systemPrompt?: string
      todosEnabled?: boolean
      // `null` on either is the explicit "no choice": the deployment default
      // voice, and no speaking-style block.
      voiceName?: string | null
      speakingStyle?: string | null
      toolPolicy?: Record<string, boolean>
      visibility?: AgentRecord['visibility']
    }) =>
      apiClient.post<AgentRecord>('/api/agents', input, undefined, AgentRecordSchema),
    onSuccess: (agent) => {
      return refreshAgentRecord(queryClient, apiClient, agent.id, {}).catch(() => undefined)
    },
  })
}

export const useUpdateAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      agentId: string
      effort?: AgentEffort
      contextStrategy?: 'standard' | 'agent_managed'
      model?: string
      /** See `useCreateAgent`: the organisation's tier, in place of a pair. */
      modelTier?: AgentModelTier
      /** See `useCreateAgent`: Thinking on the tier. */
      thinking?: StoredAgentThinking
      /** See `useCreateAgent`: which linked account the model spends. */
      modelSubscriptionId?: string | null
      name?: string
      /**
       * Ownership transitions: a user id transfers stewardship, `null` releases
       * the agent to the team. Narrower than the rest of this body — the server
       * accepts it only from the current owner or an organisation owner.
       */
      ownerUserId?: string | null
      provider?: string
      role?: string
      defaultRunCreditCap?: string | null
      systemPrompt?: string
      todosEnabled?: boolean
      /** The team's members may start their own conversation with it (Access › Who may use it). */
      membersMayStartChat?: boolean
      voiceName?: string | null
      speakingStyle?: string | null
      toolPolicy?: Record<string, boolean>
      /** Seals the instructions version an autosave sitting left open (docs/standards/agent-documents.md). */
      instructionsVersion?: true
    }) => {
      const { agentId, ...body } = input
      return apiClient.put<AgentRecord>(
        `/api/agents/${agentId}`,
        body,
        undefined,
        AgentRecordSchema,
      )
    },
    onSuccess: (agent, input) => {
      if (input.systemPrompt !== undefined || input.speakingStyle !== undefined || input.instructionsVersion) {
        void queryClient.invalidateQueries({ queryKey: agentKeys.documents(agent.id), exact: true })
      }
      return refreshAgentRecord(queryClient, apiClient, agent.id, {}).catch(() => undefined)
    },
  })
}

export const useUpdateAgentAvatar = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      agentId: string
      avatarAttachmentId: string | null
      avatarBackgroundColor?: AgentAvatarBackgroundColor
    }) =>
      apiClient.patch<AgentRecord>(`/api/agents/${input.agentId}/avatar`, {
        avatarAttachmentId: input.avatarAttachmentId,
        ...(input.avatarBackgroundColor
          ? { avatarBackgroundColor: input.avatarBackgroundColor }
          : {}),
      }, undefined, AgentRecordSchema),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}

export const useGenerateAgentAvatar = () => {
  const apiClient = useApiClient()

  return useMutation({
    mutationFn: (input: {
      agentId: string
      name?: string
      role?: string
      systemPrompt?: string
      instructions?: string
      /** One portrait in another style; absent, it is drawn in the team's. */
      style?: AgentAvatarStyle
    }) => {
      const { agentId, ...body } = input
      return apiClient.post<{
        avatarAttachmentId: string
        avatarBackgroundColor: AgentAvatarBackgroundColor
      }>(`/api/agents/${agentId}/avatar/generate`, body)
    },
  })
}

export const useBindAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { agentId: string; channelId: string; triggerMessageId?: string }) =>
      apiClient.post(`/api/agents/${input.agentId}/bindings`, {
        channelId: input.channelId,
        ...(input.triggerMessageId ? { triggerMessageId: input.triggerMessageId } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}

export const useUnbindAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { agentId: string; channelId: string }) =>
      apiClient.delete(
        `/api/agents/${input.agentId}/bindings/${input.channelId}`,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}

export type StartAgentConversationResult = {
  conversation: AgentConversationRecord
  /** Null when the conversation was started empty, which is the rail's case. */
  message: ThreadMessageRecord | null
  /**
   * True when nothing was opened because this person's last one here is still
   * empty: `conversation` is that one. The server decides it — one empty
   * conversation at a time is its rule (`startAgentConversation`) — and the
   * panel turns it into a nudge rather than a silent second row.
   */
  reused: boolean
}

/**
 * Start a fresh conversation with an agent.
 *
 * The body is the shared `StartAgentConversationBodySchema`, which is
 * `.strict()` and `.optional()` throughout: a field that is not being sent is
 * *omitted*, never sent as `null` (see `zod .strict() .optional() rejects
 * null`). The three lists a new thread changes are refreshed — the agent's own
 * conversations, the Threads inbox, and the channel list, whose unread counts
 * now sum every thread of a room.
 */
export const useStartAgentConversation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    // Plain strings rather than the wire schema's branded ids: this is the
    // JSON body, and the server is the one that parses it. Every field is
    // omitted rather than sent as `null` when absent — the body schema is
    // `.strict()` and `.optional()`, which rejects an explicit null.
    mutationFn: (input: {
      agentId: string
      channelId?: string
      title?: string
      message?: string
      clientMessageId?: string
    }) => {
      const { agentId, ...body } = input
      return apiClient.post<StartAgentConversationResult>(
        `/api/agents/${encodeURIComponent(agentId)}/conversations`,
        body,
      )
    },
    onSuccess: (result, input) => {
      if (result.message) cacheSentThreadMessage(queryClient, result.message)
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(input.agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

export const useCloneAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (agentId: string) =>
      apiClient.post<AgentRecord>(
        `/api/agents/${agentId}/clone`,
        undefined,
        undefined,
        AgentRecordSchema,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}

/**
 * Deleting an agent.
 *
 * A soft delete on the server: the row stays for audit history while every live
 * capability — bindings, triggers, runs, grants, its mailbox — is revoked in one
 * transaction. From here it simply stops existing, because
 * `buildVisibleAgentWhere` filters it out of every read.
 *
 * It exists because the members popup offered a one-tap duplicate and nothing
 * could remove what it created; one such row had to be deleted out of the
 * production database by hand.
 */
export const useDeleteAgent = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (agentId: string) => apiClient.delete<void>(`/api/agents/${agentId}?deleteDocuments=true`),
    onSuccess: async () => {
      // Channels too, not only agents: the delete removed every binding, so a
      // cached channel record still lists the agent as a participant.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
        queryClient.invalidateQueries({ queryKey: channelKeys.all }),
        queryClient.invalidateQueries({ queryKey: knowledgeKeys.spaces }),
        queryClient.invalidateQueries({ queryKey: knowledgeKeys.rootNavigation }),
      ])
    },
  })
}
