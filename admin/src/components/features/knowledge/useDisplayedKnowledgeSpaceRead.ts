import { useKnowledgeSpace, type KnowledgeSpaceRecord } from '../../../facades/knowledge/hooks'

/**
 * Resolve the space currently on screen, even when an explicit deep link
 * points outside the scoped/capped list. The detail response is authoritative
 * for permissions; list membership is only navigation state.
 */
export const useDisplayedKnowledgeSpaceRead = (
  spaces: KnowledgeSpaceRecord[],
  selectedSpaceId?: string,
) => {
  const listedSpace = spaces.find((space) => space.id === selectedSpaceId)
  const detailQuery = useKnowledgeSpace(listedSpace ? undefined : selectedSpaceId)
  // keepPreviousData may still be serving the last space while this one's
  // detail is in flight. Its permissions and title must never flash here.
  return {
    space: listedSpace ?? (detailQuery.data && detailQuery.data.id === selectedSpaceId ? detailQuery.data : null),
    isSaved: !listedSpace && detailQuery.isSaved,
    error: listedSpace ? null : detailQuery.error,
    retry: !listedSpace && detailQuery.isError ? detailQuery.refetch : undefined,
  }
}
