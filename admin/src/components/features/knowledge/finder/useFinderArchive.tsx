import { useCallback, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isArchiveFilename } from '../../../shared/file-icons'
import { ArchiveContentsDialog } from '../ArchiveContentsDialog'
import { useOpenDocument } from '../useOpenDocument'
import type { FinderVirtualRow } from './FinderVirtualColumn'

type OpenArchive = (pageId: string, spaceId: string, title: string,
  canWrite: boolean, versionId?: string) => void

export const useFinderArchive = (canWrite: boolean, onExtracted: (folderId: string, spaceId: string) => void) => {
  const openDocument = useOpenDocument()
  const [archive, setArchive] = useState<{
    pageId: string; spaceId: string; title: string; canWrite: boolean; versionId?: string
  } | null>(null)
  const openArchive: OpenArchive = useCallback((pageId, spaceId, title, writable, versionId) => {
    setArchive({ pageId, spaceId, title, canWrite: writable, versionId })
  }, [])
  const openFileOrDocument = useCallback((page: KnowledgePageRecord, openInPlace: () => void) => {
    if (page.kind === 'file' && isArchiveFilename(page.title)) {
      openArchive(page.id, page.spaceId, page.title,
        page.access === undefined ? canWrite : page.access === 'edit', page.latestVersion?.id)
      return
    }
    openDocument(page, openInPlace)
  }, [canWrite, openArchive, openDocument])
  const openVirtualArchive = useCallback((row: FinderVirtualRow): boolean => {
    if (row.kind !== 'file' || !isArchiveFilename(row.title)) return false
    openArchive(row.id, row.home.spaceId, row.title,
      row.access === undefined ? canWrite : row.access === 'edit')
    return true
  }, [canWrite, openArchive])
  const archiveDialog = archive
    ? <ArchiveContentsDialog {...archive} onClose={() => setArchive(null)}
      onExtracted={(folderId) => onExtracted(folderId, archive.spaceId)} open /> : null
  return { archiveDialog, openArchive, openDocument, openFileOrDocument, openVirtualArchive }
}
