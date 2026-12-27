import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isArchiveFilename } from '../../../shared/file-icons'
import type { useKnowledge } from '../KnowledgeProvider'
import type { useOpenDocument } from '../useOpenDocument'
import type { FinderRootRow } from './FinderRootColumn'
import type { FinderVirtualRow } from './FinderVirtualColumn'
import { canExtractVirtualArchive } from './finder-menu-target'
import type { UseFinderMenusOptions } from './finder-menu-types'

type Input = {
  first?: KnowledgePageRecord
  virtualRow?: FinderVirtualRow
  /** A root folder — My Documents, a project's, an agent's, a space — opens the way its row does. */
  rootRow?: FinderRootRow
  canWrite: boolean
  knowledge: ReturnType<typeof useKnowledge>
  onOpenArchive: UseFinderMenusOptions['onOpenArchive']
  onOpenRoot: UseFinderMenusOptions['onOpenRoot']
  openDocument: ReturnType<typeof useOpenDocument>
}

export const openFinderMenuTarget = ({ first, virtualRow, rootRow, canWrite, knowledge,
  onOpenArchive, onOpenRoot, openDocument }: Input): void => {
  if (rootRow) return onOpenRoot?.(rootRow)
  if (first) {
    if (first.kind === 'file' && isArchiveFilename(first.title) && onOpenArchive) {
      onOpenArchive(first.id, first.spaceId, first.title, canWrite, first.latestVersion?.id)
      return
    }
    const inPlace = () => knowledge.openPagePath([...knowledge.pagePath, first.id])
    if (first.kind === 'folder') inPlace()
    else openDocument(first, inPlace)
    return
  }
  if (!virtualRow) return
  if (virtualRow.kind === 'file' && isArchiveFilename(virtualRow.title) && onOpenArchive) {
    onOpenArchive(virtualRow.id, virtualRow.home.spaceId, virtualRow.title,
      canExtractVirtualArchive(virtualRow, canWrite))
    return
  }
  const inPlace = () => knowledge.openPageDeepLink({ pageId: virtualRow.id,
    spaceId: virtualRow.home.spaceId })
  if (virtualRow.kind === 'folder') inPlace()
  else openDocument({ id: virtualRow.id, spaceId: virtualRow.home.spaceId,
    title: virtualRow.title }, inPlace)
}
