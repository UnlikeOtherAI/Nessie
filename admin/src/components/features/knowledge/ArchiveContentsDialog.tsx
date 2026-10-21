import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useUnarchive } from '../../../facades/knowledge/file-hooks'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { Dialog } from '../../shared/Dialog'
import { archiveFolderTitle } from '../../shared/file-icons'
import { ArchiveContents } from './ArchiveContents'

type Props = {
  onClose: () => void
  onExtracted?: (folderId: string) => void
  open: boolean
  pageId: string
  spaceId: string
  title: string
  versionId?: string
  canWrite: boolean
}

export const ArchiveContentsDialog = ({
  canWrite, onClose, onExtracted, open, pageId, spaceId, title, versionId,
}: Props) => {
  const { t } = useTranslation('knowledgeContent')
  const { pushToast } = useToasts()
  const page = useKnowledgePage(versionId ? undefined : pageId)
  const effectiveVersionId = versionId ?? page.data?.latestVersion?.id
  const unarchive = useUnarchive()
  const [error, setError] = useState<string | null>(null)
  const folderTitle = archiveFolderTitle(title)
  const extract = () => {
    if (!effectiveVersionId) return
    unarchive.mutate({ pageId, versionId: effectiveVersionId, spaceId }, {
    onSuccess: (result) => {
      pushToast({ title: t('unarchiveDone', { title: result.title }), body: t('openFolder'),
        onOpen: onExtracted ? () => onExtracted(result.folderId) : undefined })
      onClose()
      onExtracted?.(result.folderId)
    },
    onError: (cause) => setError(cause instanceof ApiClientError && cause.code === 'ARCHIVE_FOLDER_EXISTS'
      ? t('unarchiveFolderExists', { title: folderTitle }) : t('unarchiveFailed')),
    })
  }

  return (
    <Dialog
      dismissDisabled={unarchive.isPending}
      footer={canWrite ? (
        <div className="flex items-center justify-end">
          <button
            className="admin-button admin-button-primary min-h-11"
            disabled={unarchive.isPending || !effectiveVersionId}
            onClick={extract}
            type="button"
          >
            {unarchive.isPending ? t('unarchiving') : t('unarchiveToFolder', { title: folderTitle })}
          </button>
        </div>
      ) : undefined}
      onClose={onClose}
      open={open}
      size="lg"
      title={title}
    >
      <p className="mb-3 text-sm text-[color:var(--tx2)]">
        {canWrite ? t('archiveStillCompressed') : t('archiveReadOnly')}
      </p>
      {error ? <p role="alert" className="mb-3 text-sm text-[color:var(--danger)]">{error}</p> : null}
      {effectiveVersionId ? <ArchiveContents pageId={pageId} versionId={effectiveVersionId} />
        : <p>{t('loading')}</p>}
    </Dialog>
  )
}
