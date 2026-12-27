import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { archiveFolderName } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useKnowledgePageLookup } from '../../../../facades/knowledge/hooks'
import { useUnarchive } from '../../../../facades/knowledge/file-hooks'
import { useToasts } from '../../../../providers/ToastProvider'
import { isArchiveFilename } from '../../../shared/file-icons'
import { ArchiveContentsDialog } from '../ArchiveContentsDialog'
import { useOpenDocument } from '../useOpenDocument'
import type { FinderVirtualRow } from './FinderVirtualColumn'
import { canExtractVirtualArchive } from './finder-menu-target'
import type { FinderFolderLevel } from './FinderFolderColumn'
import type { FinderSelectionEvent } from './finder-selection'

type OpenArchive = (pageId: string, spaceId: string, title: string,
  canWrite: boolean, versionId?: string, draftRevision?: number) => void

export const useFinderPageOpening = (canWrite: boolean,
  openExtracted: (target: { pageId: string; spaceId: string }) => void,
  dispatch: (event: FinderSelectionEvent) => void,
  navigation: { browseTo: (path: string[]) => void; openPagePath: (path: string[]) => void;
    pagePath: readonly string[] }) => {
  const { t } = useTranslation('knowledgeContent')
  const { pushToast } = useToasts()
  const lookupPage = useKnowledgePageLookup()
  const unarchive = useUnarchive()
  const openDocument = useOpenDocument()
  const onExtracted = useCallback((target: { pageId: string; spaceId: string }) => {
    dispatch({ columnKey: `folder:${target.pageId}`, type: 'enterColumn' })
    openExtracted(target)
  }, [dispatch, openExtracted])
  const [archive, setArchive] = useState<{
    pageId: string; spaceId: string; title: string; canWrite: boolean; versionId?: string; draftRevision?: number
  } | null>(null)
  const openArchive: OpenArchive = useCallback((pageId, spaceId, title, writable, versionId, draftRevision) => {
    setArchive({ pageId, spaceId, title, canWrite: writable, versionId, draftRevision })
  }, [])
  const openFileOrDocument = useCallback((page: KnowledgePageRecord, openInPlace: () => void) => {
    if (page.kind === 'file' && isArchiveFilename(page.title)) {
      openArchive(page.id, page.spaceId, page.title, canWrite,
        page.latestVersion?.id, page.latestVersion?.draftRevision)
      return
    }
    openDocument(page, openInPlace)
  }, [canWrite, openArchive, openDocument])
  const openPageIn = useCallback((level: FinderFolderLevel, page: KnowledgePageRecord) => {
    const prefix = navigation.pagePath.slice(0, level.depth)
    if (page.kind === 'folder') {
      navigation.browseTo([...prefix, page.id])
      dispatch({ columnKey: `folder:${page.id}`, type: 'enterColumn' })
      return
    }
    openFileOrDocument(page, () => navigation.openPagePath([...prefix, page.id]))
  }, [dispatch, navigation, openFileOrDocument])
  const openVirtualArchive = useCallback((row: FinderVirtualRow): boolean => {
    if (row.kind !== 'file' || !isArchiveFilename(row.title)) return false
    openArchive(row.id, row.home.spaceId, row.title, canExtractVirtualArchive(row, canWrite))
    return true
  }, [canWrite, openArchive])
  const unarchiveById = useCallback((pageId: string, title: string) => {
    void lookupPage.mutateAsync(pageId).then((page) => {
      const version = page.latestVersion
      if (!version) throw new Error('Missing archive version')
      return unarchive.mutateAsync({ pageId, versionId: version.id, draftRevision: version.draftRevision ?? 0,
        spaceId: page.spaceId })
        .then((result) => ({ result, spaceId: page.spaceId }))
    }).then(({ result, spaceId }) => {
      pushToast({ body: '', title: t('unarchiveDone', { title: result.title }) })
      onExtracted({ pageId: result.folderId, spaceId })
    }).catch((cause: unknown) => {
      pushToast({ body: '', title: cause instanceof ApiClientError && cause.code === 'ARCHIVE_FOLDER_EXISTS'
        ? t('unarchiveFolderExists', { title: archiveFolderName(title) }) : t('unarchiveFailed') })
    })
  }, [lookupPage, onExtracted, pushToast, t, unarchive])
  const archiveDialog = archive
    ? <ArchiveContentsDialog {...archive} onClose={() => setArchive(null)}
      onExtracted={(folderId) => onExtracted({ pageId: folderId, spaceId: archive.spaceId })} open /> : null
  return { archiveDialog, openArchive, openDocument, openFileOrDocument, openPageIn,
    openVirtualArchive, unarchiveById }
}
