import { AttachmentRecordSchema } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { attachmentPreviewPath, type AttachmentRecord } from '../../lib/uploads'
import { useAuthedObjectUrlFromPath } from '../../hooks/useAuthedFile'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useAttachmentViewer } from './AttachmentViewer'
import { AttachmentFileButton } from './AttachmentFileButton'
import { useMessageAttachmentSource } from './message-attachment-source'

/**
 * A message's file as a feed draws it. `downloadPath` and `previewPath` are
 * set only when the feed reads its files from another source than the
 * ordinary routes (`MessageAttachmentSourceContext`).
 */
export type FeedAttachment = AttachmentRecord & { downloadPath?: string; previewPath?: string | null }

// Short label for a previewable non-image (today: PDF), so a rendered first
// page still reads as a document rather than as a picture of one.
const typeBadge = (attachment: AttachmentRecord): string | null =>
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
const AttachmentPreview = ({
  attachment,
  onOpen,
  token,
}: {
  attachment: FeedAttachment
  onOpen?: (attachment: AttachmentRecord) => void
  token: string | null
}) => {
  const { t } = useTranslation('common')
  const url = useAuthedObjectUrlFromPath(
    attachment.previewPath !== undefined ? attachment.previewPath : attachmentPreviewPath(attachment), token)
  const badge = typeBadge(attachment)

  if (!url) {
    return <AttachmentFileButton attachment={attachment} sizeBytes={Number(attachment.sizeBytes)}
      onOpen={() => onOpen?.(attachment)} />
  }

  // Prefer the thumbnail's own geometry so the box is reserved at the size that
  // will actually be painted; fall back to the original's when there is none.
  const width = attachment.hasThumbnail ? attachment.thumbnailWidth : attachment.width
  const height = attachment.hasThumbnail ? attachment.thumbnailHeight : attachment.height
  const openable = Boolean(onOpen)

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

// Anything with a rendered preview shows it; everything else keeps the chip.
const hasPreview = (attachment: AttachmentRecord): boolean =>
  attachment.hasThumbnail === true || attachment.kind === 'image'

export const useMessageAttachments = (messageId: string | null): FeedAttachment[] => {
  const apiClient = useApiClient()
  const source = useMessageAttachmentSource()
  const [attachments, setAttachments] = useState<FeedAttachment[]>([])

  useEffect(() => {
    let cancelled = false
    if (!messageId) {
      setAttachments([])
      return
    }
    apiClient
      .get(source ? source.listPath(messageId) : `/api/messages/${messageId}/attachments`, AttachmentRecordSchema.array())
      .then((records) => {
        if (cancelled) return
        setAttachments(source ? records.map((record) => ({
          ...record,
          downloadPath: source.filePath(record.id),
          previewPath: record.hasThumbnail ? source.thumbnailPath(record.id)
            : record.kind === 'image' ? source.filePath(record.id) : null,
        })) : records)
      })
      .catch(() => {
        if (!cancelled) setAttachments([])
      })
    return () => {
      cancelled = true
    }
  }, [apiClient, messageId, source])

  return attachments
}

export const MessageAttachments = ({
  attachments,
  onOpenAttachment,
  omitAttachmentId,
}: {
  attachments: FeedAttachment[]
  onOpenAttachment?: (attachment: AttachmentRecord) => void
  /** Render this attachment at its owning surface instead of duplicating it here. */
  omitAttachmentId?: string | null
}) => {
  const { token } = useAuthSession()
  const localViewer = useAttachmentViewer(token)
  const openAttachment = onOpenAttachment ?? localViewer.openAttachment
  const visibleAttachments = attachments.filter((attachment) => attachment.id !== omitAttachmentId)

  if (visibleAttachments.length === 0) return null

  return (
    <div className="mt-2 flex flex-col gap-2">
      {visibleAttachments.map((attachment) =>
        hasPreview(attachment) ? (
          <AttachmentPreview
            attachment={attachment}
            key={attachment.id}
            token={token}
            onOpen={openAttachment}
          />
        ) : (
          <AttachmentFileButton attachment={attachment} key={attachment.id} sizeBytes={Number(attachment.sizeBytes)}
            onOpen={() => openAttachment(attachment)} />
        ),
      )}
      {localViewer.attachmentViewer}
    </div>
  )
}
