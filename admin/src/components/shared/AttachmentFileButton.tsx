import { ChevronRight, File } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../../lib/upload-xhr'
import type { ViewableAttachment } from './AttachmentViewer'

/** The whole received-file pill opens the one viewer; downloads live in its header. */
export const AttachmentFileButton = ({ attachment, onOpen, sizeBytes }: {
  attachment: ViewableAttachment
  onOpen: (attachment: ViewableAttachment) => void
  sizeBytes?: number
}) => {
  const { t } = useTranslation('common')
  return (
    <button aria-label={t('viewNamed', { name: attachment.filename })}
      className={[
        'flex min-h-11 w-full max-w-sm items-center gap-3 rounded-md border px-3 py-2 text-left',
        'border-[color:var(--sep)] bg-[color:var(--scrim)] hover:bg-[color:var(--overlay-weak)]',
      ].join(' ')}
      data-testid="attachment-file-open" onClick={() => onOpen(attachment)} type="button">
      <File aria-hidden="true" className="h-5 w-5 shrink-0 text-[color:var(--tx3)]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[color:var(--tx)]" title={attachment.filename}>
          {attachment.filename}
        </span>
        {sizeBytes !== undefined ? <span className="block text-xs text-[color:var(--tx3)]">{formatBytes(sizeBytes)}</span> : null}
      </span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-[color:var(--tx3)]" />
    </button>
  )
}
