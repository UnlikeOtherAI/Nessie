import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftFileMetadata } from '@nessie/schemas'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { AttachmentViewer } from '../../../shared/AttachmentViewer'

/** The owner mounts this only while its original source read and selection generation are current. */
export const FinanceDraftEvidencePreview = ({ file, path, label, onClose, onLink, onOpenSource, choosing, failed }: {
  file: FinanceDraftFileMetadata; path: string; label?: string; onClose: () => void
  onLink?: () => void; onOpenSource?: () => void; choosing?: boolean; failed?: boolean
}) => {
  const { t } = useTranslation('finance'); const session = useOptionalAuthSession()
  const [ready, setReady] = useState(false)
  const [requestId] = useState(() => crypto.randomUUID())
  const previewReady = useCallback(() => setReady(true), [])
  const previewSeparator = path.includes('?') ? '&' : '?'
  return <AttachmentViewer attachment={{ ...file, downloadPath: path + previewSeparator + 'requestId=' + requestId, privateContent: true }} blocking
    token={session?.token ?? null} onClose={onClose} onPreviewReady={previewReady} downloadErrorMessage={t('evidence.downloadFailed')}
    actions={onLink ? <button type="button" disabled={choosing || !ready}
      className="admin-button admin-button-primary admin-button-wrap min-h-11" onClick={() => { if (ready && !choosing) onLink?.() }}>
      {t(choosing ? 'evidence.checking' : 'evidence.linkFile')}</button> : undefined}
    description={<>
      {onLink && !ready ? <p>{t('evidence.previewRequired')}</p> : null}
      <p>{t('evidence.fileDetails', { mime: file.mime, bytes: file.sizeBytes })}</p>
      {label ? <p className="break-words">{t('evidence.sourceLabel', { label })}</p> : null}
      {onOpenSource ? <button type="button" disabled={choosing}
        className="admin-button admin-button-secondary min-h-11 justify-self-start" onClick={onOpenSource}>
        {t('evidence.openSource')}</button> : null}
      {failed ? <p role="alert">{t('evidence.selectionFailed')}</p> : null}
    </>} />
}
