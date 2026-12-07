import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { downloadAuthedPath } from '../../../lib/uploads'
import { Icon } from '../../primitives/icons'
import type { ViewableAttachment } from '../../shared/AttachmentViewer'
import { AttachmentFileButton } from '../../shared/AttachmentFileButton'

export type EmailAttachment = ViewableAttachment & { sizeBytes: number }

const canSendToFinance = (mime?: string): boolean => {
  if (!mime) return false
  const lower = mime.toLowerCase()
  return lower === 'application/pdf' || lower.startsWith('image/')
}

/** The same received-file doorway for hosted and live-provider mail. */
export const EmailMessageAttachments = ({
  attachments,
  downloadAllFilename = 'attachments.zip',
  downloadAllZipPath,
  onOpen,
  onSaveToDocs,
  onSendToFinance,
  token,
}: {
  attachments: EmailAttachment[]
  downloadAllFilename?: string
  downloadAllZipPath?: string
  onOpen: (attachment: ViewableAttachment) => void
  onSaveToDocs?: (attachment: EmailAttachment, index: number) => void
  onSendToFinance?: (attachment: EmailAttachment, index: number) => void
  token: string | null
}) => {
  const { t } = useTranslation('mailConnections')
  const [zipBusy, setZipBusy] = useState(false)

  const handleDownloadAll = async () => {
    if (!downloadAllZipPath || zipBusy) return
    setZipBusy(true)
    try {
      await downloadAuthedPath(downloadAllZipPath, downloadAllFilename, token)
    } finally {
      setZipBusy(false)
    }
  }

  return (
    <div className="mt-2 grid gap-2">
      {downloadAllZipPath && attachments.length >= 2 ? (
        <div>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={zipBusy}
            onClick={() => void handleDownloadAll()}
            type="button"
          >
            <Icon name="fileArchive" size="sm" />
            <span>{zipBusy ? t('attachments.downloadingZip') : t('attachments.downloadAllZip')}</span>
          </button>
        </div>
      ) : null}
      <ul className="email-attachments" data-testid="email-attachments">
        {attachments.map((attachment, index) => (
          <li className="flex w-full max-w-md flex-col gap-1.5" key={attachment.id}>
            <AttachmentFileButton attachment={attachment} onOpen={onOpen} sizeBytes={attachment.sizeBytes} />
            {(onSaveToDocs || (onSendToFinance && canSendToFinance(attachment.mime))) ? (
              <div className="flex flex-wrap items-center gap-1.5 pl-1">
                {onSaveToDocs ? (
                  <button
                    className="admin-button admin-button-secondary admin-button-compact text-xs"
                    onClick={() => onSaveToDocs(attachment, index)}
                    type="button"
                  >
                    <Icon name="fileText" size="xs" />
                    <span>{t('attachments.saveToDocs')}</span>
                  </button>
                ) : null}
                {onSendToFinance && canSendToFinance(attachment.mime) ? (
                  <button
                    className="admin-button admin-button-secondary admin-button-compact text-xs"
                    onClick={() => onSendToFinance(attachment, index)}
                    type="button"
                  >
                    <Icon name="credits" size="xs" />
                    <span>{t('bridges.sendToFinance')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
