import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useMutation } from '../../providers/useContentMutation'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { KnowledgePageRecord, KnowledgeSpaceRecord, SavePageInput } from '../knowledge/hooks'
import { fetchKnowledgeSpace } from '../knowledge/hooks'
import { knowledgeKeys } from '../knowledge/keys'
import { savedReplyKeys } from './keys'
import { usePagedList } from '../pagination/usePagedList'
import { firstPageParams, pagedListParamNames } from '../pagination/cursor-trail'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'

import { SAVED_REPLY_LABEL } from './model'
export { SAVED_REPLY_LABEL } from './model'

export const useTeamReplySpaces = (teamId: string, enabled = true) => usePagedList<KnowledgeSpaceRecord>({
  preferenceKey: 'saved-reply-spaces', paramPrefix: 'reply-spaces-', scope: teamId,
  queryKey: savedReplyKeys.spaces(teamId), enabled: enabled && Boolean(teamId),
  path: '/api/knowledge-base/spaces', params: { teamOwnedOnly: 'true' }, schema: KnowledgeSpaceResponseSchema.array(),
})

/** The page and its explicit choice share the existing list/detail cache owners. */
export const useTeamReplySpaceSelection = (teamId: string) => {
  const spaces = useTeamReplySpaces(teamId)
  const api = useApiClient()
  const client = useQueryClient()
  const context = useTeamContentContext()
  const [params, setParams] = useSearchParams()
  const names = pagedListParamNames('reply-spaces-')
  const scope = params.get(names.scope)
  const selectedId = scope && scope !== teamId ? '' : params.get('reply-space') ?? ''
  const visible = spaces.query.isSuccess ? spaces.items.find(space => space.id === selectedId) : undefined
  const exactKey = knowledgeKeys.space(selectedId || undefined)
  const active = useLayerRead(exactKey,
    Boolean(teamId && selectedId && !visible && spaces.query.isSuccess && !spaces.query.isFetching))
  const exact = useQuery({
    queryKey: exactKey,
    enabled: active,
    queryFn: () => fetchKnowledgeSpace(api, selectedId),
    select: (space: KnowledgeSpaceRecord) => {
      if (space.id !== selectedId || space.teamId !== teamId || space.deletedAt) {
        throw new Error('Selected reply space is not readable in the selected team')
      }
      return space
    },
  })
  const selectedSpace = selectedId ? exact.isError ? undefined : visible ?? (exact.isSuccess ? exact.data : undefined)
    : spaces.query.isSuccess ? spaces.items[0] : undefined
  const selectionQuery = selectedId && (exact.isError || (!visible && spaces.query.isSuccess)) ? exact : spaces.query
  const selectSpace = (id: string) => {
    assertCurrentTeamContent(context)
    setParams(current => {
      const updated = new URLSearchParams(current)
      updated.set('reply-space', id)
      updated.set(names.scope, teamId)
      return updated
    })
  }
  const selectCreatedSpace = (id: string) => {
    assertCurrentTeamContent(context)
    // Do not refetch the old cursor just before moving its owner to page one.
    void client.invalidateQueries({ queryKey: savedReplyKeys.spaces(teamId), refetchType: 'none' })
    setParams(current => {
      const updated = firstPageParams(current, names)
      updated.set('reply-space', id)
      updated.set(names.scope, teamId)
      return updated
    })
  }
  return { spaces, selectedSpace, selectionQuery, selectSpace, selectCreatedSpace }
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
