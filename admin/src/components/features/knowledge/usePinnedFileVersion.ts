import { useKnowledgeVersions, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'

export const usePinnedFileVersion = (
  pageId: string, reviewedVersion: KnowledgePageRecord['latestVersion'], versionId: string | null,
) => {
  // A newer upload can land while the person follows an About link. Never
  // substitute it for the version named in the link, even while loading.
  const history = useKnowledgeVersions(versionId && reviewedVersion?.id !== versionId ? pageId : undefined)
  const pinned = versionId && reviewedVersion?.id !== versionId
    ? history.data?.find(version => version.id === versionId && version.pageId === pageId) : reviewedVersion
  return { pinned, loading: history.isPending || history.isFetching }
}
