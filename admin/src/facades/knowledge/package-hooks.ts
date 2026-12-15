import { z } from 'zod'
import { ChannelDirectoryEntrySchema, type PackageDelta } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'

const ConversationSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
})

export const useDesignConversation = (pageId: string) =>
  useApiQuery({
    queryFn: async (api) => {
      const conversation = await api.post(
        `/api/v1/knowledge/pages/${pageId}/design-conversation`,
        {},
        undefined,
        ConversationSchema,
      )
      const entry = await api.get(`/api/v1/messaging/channels/${conversation.channelId}`, ChannelDirectoryEntrySchema)
      if (entry.access !== 'full') throw new Error('The editing conversation is unavailable')
      return { ...conversation, channel: entry.channel }
    },
    queryKey: knowledgeKeys.designConversation(pageId),
    retry: false,
    staleTime: 60_000,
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
