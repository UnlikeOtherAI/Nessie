import { useMutation } from '../../providers/useContentMutation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ChannelDirectoryEntrySchema, type PackageDelta } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'

const ConversationSchema = z.object({
  agentId: z.string().uuid(), channelId: z.string().uuid(), threadId: z.string().uuid(),
})
/** The person's own conversation with the designer about this wireframe package or HTML file. */
export const useDesignConversation = (pageId: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: knowledgeKeys.designConversation(pageId), retry: false, staleTime: 60_000,
    queryFn: async () => {
      const conversation = await api.post(`/api/v1/knowledge/pages/${pageId}/design-conversation`, {}, undefined,
        ConversationSchema)
      const entry = await api.get(`/api/v1/messaging/channels/${conversation.channelId}`, ChannelDirectoryEntrySchema)
      if (entry.access !== 'full') throw new Error('The editing conversation is unavailable')
      return { ...conversation, channel: entry.channel }
    },
  })
}
export const useEditDocumentPackage = (pageId: string) => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: (delta: PackageDelta) =>
    api.patch<KnowledgePageRecord>(`/api/v1/knowledge/pages/${pageId}/package`, delta),
  onSuccess: () => { void cache.invalidateQueries({ queryKey: knowledgeKeys.page(pageId) }) },
  onError: () => { void cache.invalidateQueries({ queryKey: knowledgeKeys.page(pageId) }) },
  })
}
