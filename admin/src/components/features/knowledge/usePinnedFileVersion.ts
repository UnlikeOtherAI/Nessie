import { type KnowledgePageRecord, type KnowledgeVersionRecord } from '../../../facades/knowledge/hooks'
import { knowledgeVersionKeys } from '../../../facades/knowledge/keys'
import { useApiQuery } from '../../../facades/shared/api-hooks'
import { withQueryParams } from '../../../lib/url'

export const usePinnedFileVersion = (
  pageId: string, reviewedVersion: KnowledgePageRecord['latestVersion'], versionId: string | null, draftRevision?: number,
) => {
  const exact = useApiQuery<KnowledgeVersionRecord>({
    enabled: Boolean(versionId),
    queryKey: knowledgeVersionKeys.pinned(pageId, versionId, draftRevision),
    path: withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}`, { draftRevision }),
    retry: false,
  })
  return { pinned: versionId ? exact.data : reviewedVersion, loading: Boolean(versionId) && exact.isPending }
}
