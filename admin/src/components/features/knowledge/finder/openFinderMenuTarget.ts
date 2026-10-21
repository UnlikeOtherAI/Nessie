import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isArchiveFilename } from '../../../shared/file-icons'
import type { useKnowledge } from '../KnowledgeProvider'
import type { useOpenDocument } from '../useOpenDocument'
import type { FinderVirtualRow } from './FinderVirtualColumn'
import type { UseFinderMenusOptions } from './finder-menu-types'

type Input = {
  first?: KnowledgePageRecord
  virtualRow?: FinderVirtualRow
  canWrite: boolean
  knowledge: ReturnType<typeof useKnowledge>
  onOpenArchive: UseFinderMenusOptions['onOpenArchive']
  openDocument: ReturnType<typeof useOpenDocument>
}

export const openFinderMenuTarget = ({ first, virtualRow, canWrite, knowledge,
  onOpenArchive, openDocument }: Input): void => {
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
      virtualRow.access === undefined ? canWrite : virtualRow.access === 'edit')
    return
  }
  const inPlace = () => knowledge.openPageDeepLink({ pageId: virtualRow.id,
    spaceId: virtualRow.home.spaceId })
  if (virtualRow.kind === 'folder') inPlace()
  else openDocument({ id: virtualRow.id, spaceId: virtualRow.home.spaceId,
    title: virtualRow.title }, inPlace)
}
