import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUnarchive } from '../../../facades/knowledge/file-hooks'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { Dialog } from '../../shared/Dialog'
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
  const extract = () => {
    if (!effectiveVersionId) return
    unarchive.mutate({ pageId, versionId: effectiveVersionId, spaceId }, {
    onSuccess: (result) => {
      pushToast({ title: t('unarchiveDone', { title: result.title }), body: '' })
      onExtracted?.(result.folderId)
      onClose()
    },
    onError: () => setError(t('unarchiveFailed')),
    })
  }

  return (
    <Dialog
      dismissDisabled={unarchive.isPending}
      footer={canWrite ? (
        <div className="flex items-center justify-end gap-3">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('close')}
          </button>
          <button className="admin-button admin-button-primary" disabled={unarchive.isPending || !effectiveVersionId}
            onClick={extract} type="button">
            {unarchive.isPending ? t('unarchiving') : t('unarchive')}
          </button>
        </div>
      ) : undefined}
      onClose={onClose}
      open={open}
      size="lg"
      title={title}
    >
      <p className="mb-3 text-sm text-[color:var(--tx2)]">{t('archiveStillCompressed')}</p>
      {error ? <p role="alert" className="mb-3 text-sm text-[color:var(--danger)]">{error}</p> : null}
      {effectiveVersionId ? <ArchiveContents pageId={pageId} versionId={effectiveVersionId} />
        : <p>{t('loading')}</p>}
    </Dialog>
  )
}
