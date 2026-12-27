import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { archiveFolderName } from '@nessie/schemas'
import { useUnarchive } from '../../../facades/knowledge/file-hooks'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { useToasts } from '../../../providers/ToastProvider'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { ArchiveContents } from './ArchiveContents'

type Props = {
  onClose: () => void
  onExtracted?: (folderId: string) => void
  open: boolean
  pageId: string
  spaceId: string
  title: string
  versionId?: string
  draftRevision?: number
  canWrite: boolean
}

export const ArchiveContentsDialog = ({
  canWrite, onClose, onExtracted, open, pageId, spaceId, title, versionId, draftRevision,
}: Props) => {
  const { t } = useTranslation('knowledgeContent')
  const { pushToast } = useToasts()
  const page = useKnowledgePage(versionId ? undefined : pageId)
  // Latest and Shared with me rows do not carry a version. A refused lookup
  // must not leave the dialog loading or let an old version be extracted.
  const effectiveVersionId = versionId ?? (page.isError ? undefined : page.data?.latestVersion?.id)
  const revision = (versionId ? draftRevision : page.data?.latestVersion?.draftRevision) ?? 0
  const unarchive = useUnarchive()
  const folderTitle = archiveFolderName(title)
  const error = unarchive.error
  const extract = () => {
    if (!effectiveVersionId || unarchive.isPending) return
    unarchive.mutate({ pageId, versionId: effectiveVersionId, draftRevision: revision, spaceId }, {
      onSuccess: (result) => {
        pushToast({ title: t('unarchiveDone', { title: result.title }), body: '' })
        onClose()
        onExtracted?.(result.folderId)
      },
      onError: claimError,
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
      {error ? <p role="alert" className="mb-3 text-sm text-[color:var(--danger-text)]">
        {error instanceof ApiClientError && error.code === 'ARCHIVE_FOLDER_EXISTS'
          ? t('unarchiveFolderExists', { title: folderTitle }) : t('unarchiveFailed')}
      </p> : null}
      <QueryState errorLabel={t('pageLoadError')} loadingLabel={t('loading')} query={{
        isLoading: !effectiveVersionId && page.isFetching,
        isError: !effectiveVersionId,
        refetch: page.refetch,
      }}>
        {() => effectiveVersionId
          ? <ArchiveContents pageId={pageId} versionId={effectiveVersionId} draftRevision={revision} />
          : null}
      </QueryState>
    </Dialog>
  )
}
