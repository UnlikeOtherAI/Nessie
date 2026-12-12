import { useCallback, useMemo } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { useKnowledge } from '../KnowledgeProvider'
import type { FinderFolderLevel } from './FinderFolderColumn'
import { sortFinderRows, type FinderSort } from './finder-sort'
import { agentDocumentsSpaceDisplayName } from '../../../../lib/document-name'
import { finderText } from './finder-text'

/**
 * The Finder's columns, as data: the browse path as pages, one
 * `FinderFolderLevel` per open folder, and the sorted (and, under Needs
 * review, filtered) rows of any parent. Extracted from `DocumentsFinder`
 * whole — the derivation is one responsibility and the host file sits at the
 * size cap.
 */
export const useFinderLevels = ({
  knowledge,
  reviewVisibleIds,
  sort,
  spaceDisplayName,
  virtualKind,
}: {
  knowledge: ReturnType<typeof useKnowledge>
  /** Pages visible under Needs review, or null when the filter is off. */
  reviewVisibleIds: Set<string> | null
  sort: FinderSort
  spaceDisplayName?: string
  virtualKind: string | null
}) => {
  const { childrenOf, pagePath, pageById, rootPages, selectedSpace, selectedSpaceId } = knowledge

  // The browse path, as pages — minus the open page on the end of it. A
  // document is *in* a folder, never a folder itself, so a path ending in one
  // must not grow a column: the Finder drew an empty column named after the
  // open document, said "Nothing here yet" inside it, and on `single` that
  // column was the whole screen.
  const pathPages = useMemo(
    () => {
      const pages = pagePath
        .map((id) => pageById(id))
        .filter((page): page is KnowledgePageRecord => Boolean(page))
      return pages.at(-1) && pages.at(-1)?.kind !== 'folder' ? pages.slice(0, -1) : pages
    },
    [pageById, pagePath],
  )

  const rowsIn = useCallback(
    (parentPageId: string | null): KnowledgePageRecord[] => {
      const all = parentPageId === null ? rootPages : childrenOf(parentPageId)
      const filtered = reviewVisibleIds ? all.filter((page) => reviewVisibleIds.has(page.id)) : all
      return sortFinderRows(filtered, sort)
    },
    [childrenOf, reviewVisibleIds, rootPages, sort],
  )

  const levels: FinderFolderLevel[] = useMemo(() => {
    if (!selectedSpaceId || virtualKind) return []
    // An agent's Documents home is named `${agent} — Documents`; in the
    // column's own header the suffix is furniture (lib/document-name.ts).
    const spaceName = spaceDisplayName ?? selectedSpace?.name ?? finderText('documents', 'Documents')
    return [
      {
        depth: 0,
        key: `space:${selectedSpaceId}`,
        parentPageId: null,
        title: selectedSpace?.ownerAgentId
          ? agentDocumentsSpaceDisplayName(spaceName)
          : spaceName,
      },
      ...pathPages.map((folder, index) => ({
        depth: index + 1,
        key: `folder:${folder.id}`,
        parentPageId: folder.id,
        title: folder.title,
      })),
    ]
  }, [selectedSpace?.name, selectedSpace?.ownerAgentId, pathPages, selectedSpaceId, spaceDisplayName, virtualKind])

  return { levels, pathPages, rowsIn }
}
