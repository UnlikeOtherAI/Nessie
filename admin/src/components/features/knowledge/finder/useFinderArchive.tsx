import { useCallback, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isArchiveFilename } from '../../../shared/file-icons'
import { ArchiveContentsDialog } from '../ArchiveContentsDialog'
import { useOpenDocument } from '../useOpenDocument'

type OpenArchive = (pageId: string, spaceId: string, title: string,
  canWrite: boolean, versionId?: string) => void

export const useFinderArchive = (canWrite: boolean) => {
  const openDocument = useOpenDocument()
  const [archive, setArchive] = useState<{
    pageId: string; spaceId: string; title: string; canWrite: boolean; versionId?: string
  } | null>(null)
  const openArchive: OpenArchive = useCallback((pageId, spaceId, title, writable, versionId) => {
    setArchive({ pageId, spaceId, title, canWrite: writable, versionId })
  }, [])
  const openFileOrDocument = useCallback((page: KnowledgePageRecord, openInPlace: () => void) => {
    if (page.kind === 'file' && isArchiveFilename(page.title)) {
      openArchive(page.id, page.spaceId, page.title, canWrite, page.latestVersion?.id)
      return
    }
    openDocument(page, openInPlace)
  }, [canWrite, openArchive, openDocument])
  const archiveDialog = archive
    ? <ArchiveContentsDialog {...archive} onClose={() => setArchive(null)} open /> : null
  return { archiveDialog, openArchive, openDocument, openFileOrDocument }
}
