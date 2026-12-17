import { useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { DocumentContentsSchema } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export const useDocumentContents = (
  pageId: string,
  versionId: string | undefined,
  draftRevision: number | undefined,
  input: { section: number; query: string; searchPage: number; retry: number; enabled: boolean },
) => {
  const scope = useTeamContentContext()
  const pendingRetry = useRef<string | null>(null)
  const fileKey = `${scope.generation}:${pageId}:${versionId}:${draftRevision ?? 0}`
  const query = useApiQuery({
    enabled: input.enabled && Boolean(versionId),
    gcTime: 0,
    queryFn: async (api) => {
      const retry = pendingRetry.current === fileKey ? ((pendingRetry.current = null), '1') : undefined
      return DocumentContentsSchema.parse(
        await api.get(withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/contents`, {
          draftRevision: draftRevision ?? 0,
          section: input.query ? 0 : input.section,
          take: input.query ? 10 : 1,
          skip: input.query ? input.searchPage * 10 : 0,
          query: input.query || undefined,
          retry,
        })),
      )
    },
    queryKey: knowledgeKeys.documentContents(
      pageId,
      scope.generation,
      versionId,
      draftRevision ?? 0,
      input.section,
      input.query,
      input.searchPage,
    ),
    refetchInterval: (state) => (['queued', 'processing'].includes(state.state.data?.status ?? '') ? 1500 : false),
    retry: false,
    staleTime: 0,
  })
  return {
    ...query,
    retryPreparation: () => {
      pendingRetry.current = fileKey
      return query.refetch()
    },
    unsupported: query.error instanceof ApiClientError && query.error.code === 'DOCUMENT_PREVIEW_UNSUPPORTED',
    tooLarge: query.error instanceof ApiClientError && query.error.code === 'DOCUMENT_PROCESSING_LIMIT',
  }
}

const selectionFor = (key: string) => ({ key, section: 0, draft: '', query: '', searchPage: 0, jump: '1', retry: 0 })

export const useDocumentContentController = (
  pageId: string, versionId: string | undefined, draftRevision: number | undefined, enabled: boolean,
) => {
  const scope = useTeamContentContext()
  const key = `${scope.generation}:${pageId}:${versionId}:${draftRevision ?? 0}`
  const [saved, setSaved] = useState(() => selectionFor(key))
  const selection = saved.key === key ? saved : selectionFor(key)
  const patch = (values: Partial<typeof selection>): void => setSaved({ ...selection, ...values, key })
  const result = useDocumentContents(pageId, versionId, draftRevision, { ...selection, enabled })
  return {
    result,
    selection,
    patch,
    search: () => patch({ query: selection.draft.trim(), searchPage: 0, section: 0, jump: '1' }),
    openPart: (section: number) => patch({ section, query: '', draft: '', jump: String(section + 1) }),
    retry: result.retryPreparation,
  }
}

export type DocumentContentController = ReturnType<typeof useDocumentContentController>
