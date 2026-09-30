import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { KnowledgePageRecord, KnowledgeSpaceRecord, SavePageInput } from '../knowledge/hooks'
import { knowledgeKeys } from '../knowledge/keys'
import { savedReplyKeys } from './keys'

export const SAVED_REPLY_LABEL = 'comms-saved-reply'

export const useTeamReplySpaces = (teamId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({
    queryKey: savedReplyKeys.spaces(teamId),
    enabled: enabled && Boolean(teamId),
    queryFn: async (): Promise<KnowledgeSpaceRecord[]> => {
      const spaces: KnowledgeSpaceRecord[] = []
      let cursor: string | null = null
      do {
        const params = new URLSearchParams({ limit: '200' })
        if (cursor) params.set('cursor', cursor)
        const page = await api.getPage(`/api/knowledge-base/spaces?${params}`,
          KnowledgeSpaceResponseSchema.array())
        spaces.push(...page.data.filter((space) => space.teamId === teamId))
        cursor = page.meta?.nextCursor ?? null
      } while (cursor)
      return spaces
    },
  })
}

type SavedReplyHit = { page: KnowledgePageRecord; snippet: string }
type SavedReplySearchPage = { hits: SavedReplyHit[]; nextCursor: string | null }

export const useSavedReplies = (spaceId: string, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery<SavedReplySearchPage>({
    queryKey: savedReplyKeys.search(spaceId, query),
    enabled: Boolean(spaceId),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    queryFn: async ({ pageParam }) => {
      const response = await api.postPage<SavedReplyHit[]>('/api/knowledge-base/search', {
        spaceId,
        labels: [SAVED_REPLY_LABEL],
        query: query.trim() || undefined,
        cursor: pageParam ?? undefined,
        limit: 50,
        mode: 'keyword',
      })
      return {
        hits: response.data.filter(({ page }) => page.kind === 'document'),
        nextCursor: response.meta?.nextCursor ?? null,
      }
    },
  })
}

export const useCreateSavedReply = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { space: KnowledgeSpaceRecord; page: SavePageInput }) => {
      if (!input.space.canWrite || !input.space.teamId) throw new Error('A writable team Knowledge space is required')
      return api.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${input.space.id}/pages`, {
        ...input.page,
        labels: [...new Set([...(input.page.labels ?? []), SAVED_REPLY_LABEL])],
      })
    },
    onSuccess: (page) => {
      void queryClient.invalidateQueries({ queryKey: savedReplyKeys.all })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(page.spaceId) })
    },
  })
}
