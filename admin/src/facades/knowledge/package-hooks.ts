import { z } from 'zod'
import { ChannelDirectoryEntrySchema, PageStepsSchema, type PackageDelta } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'

export const DesignConversationSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
})

/** `enabled` false reads what is known already and opens no conversation of its own. */
export const useDesignConversation = (pageId: string, enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => {
      const conversation = await api.post(
        `/api/v1/knowledge/pages/${pageId}/design-conversation`,
        {},
        undefined,
        DesignConversationSchema,
      )
      const entry = await api.get(`/api/v1/messaging/channels/${conversation.channelId}`, ChannelDirectoryEntrySchema)
      if (entry.access !== 'full') throw new Error('The editing conversation is unavailable')
      return { ...conversation, channel: entry.channel }
    },
    queryKey: knowledgeKeys.designConversation(pageId),
    retry: false,
    staleTime: 60_000,
  })

/** Where Undo and Redo lead from `saved`, the state of the page this viewer shows. */
export const useKnowledgePageSteps = (pageId: string, saved: string | null) =>
  useApiQuery({
    enabled: saved !== null,
    queryFn: (api) => api.get(`/api/v1/knowledge/pages/${pageId}/steps`, PageStepsSchema),
    queryKey: knowledgeKeys.steps(pageId, saved ?? 'none'),
    // The place in the bar holds still while the next state is asked about.
    placeholderData: (known) => known,
  })

export const useEditDocumentPackage = (pageId: string) =>
  useApiMutation({
    invalidate: [knowledgeKeys.page(pageId)],
    mutationFn: (api, delta: PackageDelta) =>
      api.patch<KnowledgePageRecord>(`/api/v1/knowledge/pages/${pageId}/package`, delta),
    onError: (_e, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(pageId) })
    },
  })
