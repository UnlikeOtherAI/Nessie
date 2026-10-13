import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, File, FileImage, FileText } from 'lucide-react'
import { canViewAttachment, type ViewableAttachment } from '../../shared/AttachmentViewer'
import { downloadAuthedPath } from '../../../lib/uploads'
import { formatBytes } from '../../../lib/upload-xhr'

export type EmailAttachment = ViewableAttachment & { sizeBytes: number }

/** The same received-file controls for hosted and live-provider mail. */
export const EmailMessageAttachments = ({ attachments, onOpen, token }: {
  attachments: EmailAttachment[]
  onOpen: (attachment: ViewableAttachment) => void
  token: string | null
}) => (
  <ul className="email-attachments" data-testid="email-attachments">
    {attachments.map((attachment) => (
      <EmailAttachmentRow attachment={attachment} key={attachment.id} onOpen={onOpen} token={token} />
    ))}
  </ul>
)

const EmailAttachmentRow = ({ attachment, onOpen, token }: {
  attachment: EmailAttachment
  onOpen: (attachment: ViewableAttachment) => void
  token: string | null
}) => {
  const { t } = useTranslation('common')
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  const Glyph = attachment.mime.startsWith('image/') ? FileImage
    : attachment.mime === 'application/pdf' || attachment.mime.startsWith('text/') ? FileText : File
  const download = async () => {
    setFailed(false)
    setDownloading(true)
    try { await downloadAuthedPath(attachment.downloadPath ?? `/api/attachments/${attachment.id}`, attachment.filename, token) }
    catch { setFailed(true) }
    finally { setDownloading(false) }
  }
  return (
    <li className="email-attachment">
      <Glyph aria-hidden="true" size={20} strokeWidth={1.8} />
      <div className="min-w-0 flex-1">
        {canViewAttachment(attachment) ? (
          <button aria-label={t('viewNamed', { name: attachment.filename })} className="email-attachment-name"
            onClick={() => onOpen(attachment)} title={attachment.filename} type="button">{attachment.filename}</button>
        ) : <span className="email-attachment-name" title={attachment.filename}>{attachment.filename}</span>}
        <span className="block text-xs text-[color:var(--tx3)]">{formatBytes(attachment.sizeBytes)}</span>
        {failed ? <span className="block text-xs text-[color:var(--danger)]" role="alert">{t('attachment.downloadFailed')}</span> : null}
      </div>
      <button aria-label={t('attachment.downloadNamed', { name: attachment.filename })}
        className="admin-button admin-button-secondary admin-button-compact shrink-0" disabled={downloading}
        onClick={() => void download()} type="button">
        <Download aria-hidden="true" size={16} />
        {downloading ? t('attachment.downloading') : t('attachment.download')}
      </button>
    </li>
  )
}
