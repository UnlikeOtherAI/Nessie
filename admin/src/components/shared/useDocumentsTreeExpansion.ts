import { useCallback, useEffect, useMemo, useState } from 'react'

import { groupExpansionId, type SidebarMenuExpansionController } from './sidebar-menu'

const PAGE = 'page:'
const FOLDER = 'folder:'

/**
 * A folder's id among what is open. The Projects menu reads it too: the
 * documents a Docs tab publishes into it open and close by the same id.
 */
export const pageExpansionId = (pageId: string): string => `${PAGE}${pageId}`

const opened = (current: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> =>
  (ids.every((id) => current.has(id)) ? current : new Set([...current, ...ids]))

const toggled = (current: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(current)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

type DocumentsTreeExpansionInput = {
  /** The column whose inline "new folder" field is showing, if any. */
  createFolderColumnKey: string | null
  /** The folders down to the page on screen, outermost first. */
  pagePath: readonly string[]
  selectedSpaceId: string | undefined
}

/**
 * What is open in the Documents tree, for as long as the tree is on screen.
 *
 * A space is open while it is the selected one: opening a space is what
 * selects it, so only one is open at a time. Its chevron can close it by
 * hand; selecting it again, or another, opens it. Folders open when pressed,
 * and the folders down to the page on screen open by themselves, so a deep
 * link never hides the row the reader is standing on. A folder a new folder
 * is being named in opens too, even one closed by hand, so its field shows.
 */
export const useDocumentsTreeExpansion = ({
  createFolderColumnKey,
  pagePath,
  selectedSpaceId,
}: DocumentsTreeExpansionInput) => {
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedPageIds, setExpandedPageIds] = useState<ReadonlySet<string>>(() => new Set())
  const [closedSpaceId, setClosedSpaceId] = useState<string | null>(null)
  const namingInPageId = createFolderColumnKey?.startsWith(FOLDER)
    ? createFolderColumnKey.slice(FOLDER.length)
    : null

  useEffect(() => {
    setExpandedPageIds((current) => opened(current, pagePath))
  }, [pagePath])

  useEffect(() => {
    if (namingInPageId) setExpandedPageIds((current) => opened(current, [namingInPageId]))
  }, [namingInPageId])

  // Closing by hand lasts until the reader selects something else.
  useEffect(() => { setClosedSpaceId(null) }, [selectedSpaceId])

  const togglePage = useCallback((pageId: string) => {
    setExpandedPageIds((current) => toggled(current, pageId))
  }, [])

  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => {
      if (id.startsWith(PAGE)) return expandedPageIds.has(id.slice(PAGE.length))
      if (id.startsWith(groupExpansionId(''))) return !foldedGroups.has(id)
      return fallback
    },
    toggle: (id) => {
      if (id.startsWith(PAGE)) togglePage(id.slice(PAGE.length))
      else setFoldedGroups((current) => toggled(current, id))
    },
  }), [expandedPageIds, foldedGroups, togglePage])

  return {
    controller,
    expandedPageIds,
    /** The selected space, unless the reader closed it by hand. */
    openSpaceId: selectedSpaceId !== undefined && selectedSpaceId !== closedSpaceId
      ? selectedSpaceId
      : undefined,
    reopenSpace: useCallback(() => setClosedSpaceId(null), []),
    closeSpace: setClosedSpaceId,
    togglePage,
  }
}
