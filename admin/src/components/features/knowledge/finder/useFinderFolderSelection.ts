import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { useKnowledge } from '../KnowledgeProvider'
import { isAgentDraft } from '../page-status'
import type { FinderFolderLevel } from './FinderFolderColumn'
import { emptyFinderSelection, finderSelectionReducer } from './finder-selection'
import { agentDraftVisibleIds, sortFinderRows, type FinderSort } from './finder-sort'
import { agentDocumentsSpaceDisplayName } from './agent-space-name'
import { finderText } from './finder-text'
import { isKnowledgeAgentsRoute } from './finder-route-columns'

type Input = {
  knowledge: ReturnType<typeof useKnowledge>
  orgScope: boolean
  pathname: string
  single: boolean
  sort: FinderSort
  spaceDisplayName?: string
  virtualKind: 'latest' | 'shared-with-me' | null
}

/** Folder rows and selection share one model across the Finder's layouts. */
export const useFinderFolderSelection = ({ knowledge, orgScope, pathname, single,
  sort, spaceDisplayName, virtualKind }: Input) => {
  const { childrenOf, pagePath, pageById, rootPages, selectedSpace, selectedSpaceId } = knowledge
  // ── Needs review ──────────────────────────────────────────────────────────
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false)
  useEffect(() => setNeedsReviewOnly(false), [selectedSpaceId])
  const agentDraftCount = useMemo(
    () => knowledge.pages.filter(isAgentDraft).length,
    [knowledge.pages],
  )
  const reviewVisibleIds = useMemo(
    () => (needsReviewOnly
      ? agentDraftVisibleIds(knowledge.pages, isAgentDraft, pageById)
      : null),
    [knowledge.pages, needsReviewOnly, pageById],
  )

  // ── The columns, as data ──────────────────────────────────────────────────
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
    // column's own header the suffix is furniture (agent-space-name.ts).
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

  const virtualColumnKey = virtualKind ? `virtual:${virtualKind}` : null
  const agentsDirectorySelected = knowledge.selectedRoot?.kind === 'agents'
    || knowledge.selectedRoot?.kind === 'agent-space'
  // On a phone every addressable Knowledge root destination is already a
  // route layer. Keep its column mounted from the route even during the short
  // fetch/state sync on a cold deep link; otherwise the route and a nested
  // column stage both push and the old Documents screen remains on top.
  const agentsDirectoryRendered = agentsDirectorySelected
    || (single && orgScope && isKnowledgeAgentsRoute(pathname))
  const agentsColumnKey = agentsDirectoryRendered ? 'virtual:agents' : null
  const deepestKey = virtualColumnKey ?? levels.at(-1)?.key ?? agentsColumnKey ?? 'root'
  const [selection, dispatch] = useReducer(finderSelectionReducer, emptyFinderSelection(deepestKey))

  // The column holding the selection, else the deepest open one — where a new
  // folder or file lands.
  const activeKey = selection.ids.length > 0 ? selection.columnKey : deepestKey
  const activeLevel = levels.find((level) => level.key === activeKey)
  const activeParentPageId = activeLevel?.parentPageId ?? null
  const rootColumnActive = activeKey === 'root'
  const activeRows = useMemo(
    () => (virtualColumnKey || !activeLevel ? [] : rowsIn(activeLevel.parentPageId)),
    [activeLevel, rowsIn, virtualColumnKey],
  )

  // A selection that outlives its row is a toolbar acting on nothing.
  useEffect(() => {
    if (virtualColumnKey || !activeLevel) return
    dispatch({
      columnKey: activeLevel.key,
      order: activeRows.map((page) => page.id),
      type: 'reconcile',
    })
  }, [activeLevel, activeRows, virtualColumnKey])

  return { activeKey, activeParentPageId, activeRows, agentDraftCount, agentsDirectoryRendered,
    dispatch, levels, needsReviewOnly, pathPages, rootColumnActive, rowsIn, selection,
    setNeedsReviewOnly, virtualColumnKey }
}
