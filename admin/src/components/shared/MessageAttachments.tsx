import { AttachmentRecordSchema } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { sanitizeHttpUrl, type AttachmentRecord } from '@nessie/schemas'
import { attachmentPath, attachmentThumbnailPath, downloadAuthedPath } from '../../lib/uploads'
import { useAuthedObjectUrlFromPath } from '../../hooks/useAuthedFile'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { canViewAttachment } from './AttachmentViewer'

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The common rendering contract for API message files and task-owned files. */
export type AttachmentViewRecord = Pick<AttachmentRecord,
  'filename' | 'hasThumbnail' | 'id' | 'kind' | 'mime' | 'sizeBytes'> & {
    downloadPath?: string
    externalUrl?: string | null
    height?: number | null
    thumbnailHeight?: number | null
    thumbnailPath?: string | null
    thumbnailWidth?: number | null
    width?: number | null
  }

// Short label for a previewable non-image (today: PDF), so a rendered first
// page still reads as a document rather than as a picture of one.
const typeBadge = (attachment: AttachmentViewRecord): string | null =>
  attachment.mime === 'application/pdf' ? 'PDF' : null

/**
 * Inline preview of one attachment.
 *
 * The feed loads the THUMBNAIL, never the original — that is the whole point:
 * a 4 MB photo used to transfer 4 MB to paint a 320px box. The original is
 * fetched only when the reader opens the full-size viewer. Attachments stored
 * before thumbnails existed have none (there is no backfill), so an image
 * without one falls back to the original and everything else to a chip.
 */
const AttachmentPreview = <T extends AttachmentViewRecord,>({
  attachment,
  onOpen,
  token,
}: {
  attachment: T
  onOpen?: (attachment: T) => void
  token: string | null
}) => {
  const { t } = useTranslation('common')
  const isImage = attachment.kind === 'image'
  const path = attachment.hasThumbnail
    ? attachment.thumbnailPath ?? attachmentThumbnailPath(attachment.id)
    : isImage
      ? attachment.downloadPath ?? attachmentPath(attachment.id)
      : null
  const url = useAuthedObjectUrlFromPath(path, token)
  const badge = typeBadge(attachment)

  if (!url) {
    return <DownloadChip attachment={attachment} token={token} />
  }

  // Prefer the thumbnail's own geometry so the box is reserved at the size that
  // will actually be painted; fall back to the original's when there is none.
  const width = attachment.hasThumbnail ? attachment.thumbnailWidth ?? undefined : attachment.width ?? undefined
  const height = attachment.hasThumbnail ? attachment.thumbnailHeight ?? undefined : attachment.height ?? undefined
  const openable = Boolean(onOpen) && canViewAttachment(attachment)

  const image = (
    <img
      alt={attachment.filename}
      // h-auto/w-auto keep the intrinsic ratio: the column is a flex container,
      // whose default `align-items: stretch` would otherwise widen the image to
      // the message column while max-h-80 caps its height, squashing it.
      className={[
        'h-auto w-auto max-h-80 max-w-full self-start object-contain',
        'rounded-md border border-[color:var(--sep)]',
      ].join(' ')}
      decoding="async"
      // Intrinsic size reserves the right box before the bytes load, so the
      // feed does not jump.
      height={height}
      // Below-the-fold previews are not fetched until they approach the
      // viewport — a long channel no longer pays for its whole history.
      loading="lazy"
      src={url}
      width={width}
    />
  )

  const framed = badge ? (
    <span className="relative inline-flex self-start">
      {image}
      <span
        className={[
          'pointer-events-none absolute left-2 top-2 rounded px-1.5 py-0.5',
          'bg-[var(--scrim-strong)] text-[10px] font-semibold tracking-wide',
          'text-[color:var(--tx)]',
        ].join(' ')}
      >
        {badge}
      </span>
    </span>
  ) : (
    image
  )

  if (!openable) {
    return framed
  }
  return (
    <button
      aria-label={t('viewNamed', { name: attachment.filename })}
      className={[
        'inline-flex w-fit cursor-zoom-in self-start rounded-md',
        'transition-opacity hover:opacity-90',
      ].join(' ')}
      data-testid="attachment-preview-open"
      onClick={() => onOpen?.(attachment)}
      type="button"
    >
      {framed}
    </button>
  )
}

const DownloadChip = ({
  attachment,
  token,
}: {
  attachment: AttachmentViewRecord
  token: string | null
}) => {
  const [downloading, setDownloading] = useState(false)
  const handleDownload = () => {
    setDownloading(true)
    void downloadAuthedPath(attachment.downloadPath ?? attachmentPath(attachment.id), attachment.filename, token)
      .catch(() => undefined)
      .finally(() => setDownloading(false))
  }
  return (
    <button
      className={[
        'inline-flex items-center gap-2 rounded-md border',
        'border-[color:var(--sep)] bg-[color:var(--scrim)] px-3 py-2',
        'text-xs text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]',
      ].join(' ')}
      disabled={downloading}
      onClick={handleDownload}
      type="button"
    >
      <span className="font-semibold text-[color:var(--tx)]">{attachment.filename}</span>
      <span>{formatBytes(Number(attachment.sizeBytes))}</span>
      <span>{downloading ? '…' : '↓'}</span>
    </button>
  )
}

const ExternalAttachmentLink = ({ attachment }: { attachment: AttachmentViewRecord }) => {
  const href = sanitizeHttpUrl(attachment.externalUrl ?? '')
  return href ? (
    <a className="w-fit text-xs text-[color:var(--tx2)] underline hover:text-[color:var(--tx)]"
      href={href} rel="noopener noreferrer" target="_blank">
      {attachment.filename} ↗
    </a>
  ) : <span className="text-xs text-[color:var(--tx2)]">{attachment.filename}</span>
}

// Anything with a rendered preview shows it; everything else keeps the chip.
const hasPreview = (attachment: AttachmentViewRecord): boolean =>
  attachment.hasThumbnail === true || attachment.kind === 'image'

export const useMessageAttachments = (messageId: string | null): AttachmentRecord[] => {
  const apiClient = useApiClient()
  const [attachments, setAttachments] = useState<AttachmentRecord[]>([])

  useEffect(() => {
    let cancelled = false
    if (!messageId) {
      setAttachments([])
      return
    }
    apiClient
      .get(`/api/messages/${messageId}/attachments`, AttachmentRecordSchema.array())
      .then((records) => {
        if (!cancelled) setAttachments(records)
      })
      .catch(() => {
        if (!cancelled) setAttachments([])
      })
    return () => {
      cancelled = true
    }
  }, [apiClient, messageId])

  return attachments
}

export const MessageAttachments = <T extends AttachmentViewRecord,>({
  attachments,
  onOpenAttachment,
  omitAttachmentId,
}: {
  attachments: T[]
  onOpenAttachment?: (attachment: T) => void
  /** Render this attachment at its owning surface instead of duplicating it here. */
  omitAttachmentId?: string | null
}) => {
  const { token } = useAuthSession()
  const visibleAttachments = attachments.filter((attachment) => attachment.id !== omitAttachmentId)

  if (visibleAttachments.length === 0) return null

  return (
    <div className="mt-2 flex flex-col gap-2">
      {visibleAttachments.map((attachment) => attachment.externalUrl !== undefined ? (
        <ExternalAttachmentLink attachment={attachment} key={attachment.id} />
      ) : hasPreview(attachment) ? (
          <AttachmentPreview
            attachment={attachment}
            key={attachment.id}
            token={token}
            onOpen={onOpenAttachment}
          />
        ) : (
          <DownloadChip attachment={attachment} key={attachment.id} token={token} />
        ))}
    </div>
  )
}
