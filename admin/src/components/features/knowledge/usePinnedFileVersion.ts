import { useKnowledgeVersions, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'

export const usePinnedFileVersion = (
  pageId: string, reviewedVersion: KnowledgePageRecord['latestVersion'], versionId: string | null, draftRevision?: number,
) => {
  // A newer upload can land while the person follows an About link. Never
  // substitute it for the version named in the link, even while loading.
  const otherVersion = Boolean(versionId && reviewedVersion?.id !== versionId)
  const history = useKnowledgeVersions(otherVersion ? pageId : undefined)
  const pinned = versionId && reviewedVersion?.id !== versionId
    ? history.data?.find(version => version.id === versionId && version.pageId === pageId) : reviewedVersion
  return { pinned: draftRevision === undefined || (pinned?.draftRevision ?? 0) === draftRevision ? pinned : null,
    loading: otherVersion && (history.isPending || history.isFetching) }
}
