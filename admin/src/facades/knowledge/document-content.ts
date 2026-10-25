import { useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { DocumentContentsSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useRef, useState } from 'react'
import { knowledgeKeys } from './keys'

export const useDocumentContents = (pageId: string, versionId: string | undefined,
  input: { section: number; query: string; searchPage: number; retry: number; enabled: boolean }) => {
  const api = useApiClient()
  const scope = useTeamContentContext()
  const pendingRetry = useRef<string | null>(null)
  const fileKey = `${scope.generation}:${pageId}:${versionId}`
  const query = useQuery({
    queryKey: knowledgeKeys.documentContents(pageId, scope.generation, versionId,
      input.section, input.query, input.searchPage),
    enabled: input.enabled && Boolean(versionId), retry: false, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams({ section: String(input.query ? 0 : input.section),
        take: String(input.query ? 10 : 1), skip: String(input.query ? input.searchPage * 10 : 0) })
      if (input.query) params.set('query', input.query)
      if (pendingRetry.current === fileKey) { pendingRetry.current = null; params.set('retry', '1') }
      return DocumentContentsSchema.parse(await api.get(
        `/api/knowledge-base/pages/${pageId}/versions/${versionId}/contents?${params}`))
    },
    refetchInterval: state => ['queued', 'processing'].includes(state.state.data?.status ?? '') ? 1500 : false,
  })
  return { ...query, retryPreparation: () => { pendingRetry.current = fileKey; return query.refetch() },
    unsupported: query.error instanceof ApiClientError
    && query.error.code === 'DOCUMENT_PREVIEW_UNSUPPORTED', tooLarge: query.error instanceof ApiClientError
      && query.error.code === 'DOCUMENT_PROCESSING_LIMIT' }
}

const selectionFor = (key: string) => ({ key, section: 0, draft: '', query: '', searchPage: 0, jump: '1', retry: 0 })
export const useDocumentContentController = (pageId: string, versionId: string | undefined, enabled: boolean) => {
  const scope = useTeamContentContext()
  const key = `${scope.generation}:${pageId}:${versionId}`
  const [saved, setSaved] = useState(() => selectionFor(key))
  // A changed file/team never sends the previous document's private search to its API.
  const selection = saved.key === key ? saved : selectionFor(key)
  const patch = (values: Partial<typeof selection>): void => setSaved({ ...selection, ...values, key })
  const result = useDocumentContents(pageId, versionId, { ...selection, enabled })
  return { result, selection, patch,
    search: () => patch({ query: selection.draft.trim(), searchPage: 0, section: 0, jump: '1' }),
    openPart: (section: number) => patch({ section, query: '', draft: '', jump: String(section + 1) }),
    retry: result.retryPreparation,
  }
}
export type DocumentContentController = ReturnType<typeof useDocumentContentController>
