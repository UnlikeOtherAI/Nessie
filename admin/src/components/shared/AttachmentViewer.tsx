import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { attachmentPath, downloadAuthedPath, saveDownloadBlob, type AttachmentRecord } from '../../lib/uploads'
import { readTeamContentContext, subscribeTeamContent } from '../../lib/team-content-context'
import { useAuthedObjectUrlStateFromPath } from '../../hooks/useAuthedFile'
import { OverlayPortal } from '../overlays/OverlayPortal'
import { useOverlay } from '../overlays/useOverlay'
import { StreamingMediaPreview } from './StreamingMediaPreview'
import { ImagePdfPreview } from './ImagePdfPreview'
import { RetryableTextFilePreview } from './TextFilePreview'
import { QueryState } from './QueryState'
import { attachmentPreviewKind } from './attachment-preview-kind'
import { AttachmentSaveToDocs } from './AttachmentSaveToDocs'
import { LocalAttachmentPreview } from './LocalAttachmentPreview'

/**
 * Full-size view of one attachment: the ORIGINAL bytes, not the feed's
 * thumbnail. Opened by tapping a preview.
 *
 * Rendered by the feed rather than by the message row, because a modal inside a
 * row would inherit its ancestors' stacking and overflow contexts.
 * `useAttachmentViewer` is the seam — same shape as `useThoughtProcessDialog`,
 * which is how the reply panel gets this for free.
 *
 * It takes only what it shows, so a tool call's screenshot — a ref, not an
 * `AttachmentRecord` — opens in the same viewer. Opened from inside a modal (a
 * screenshot in the thought-process dialog) it is the sanctioned `blocking`
 * nesting: above that modal for paint, focus and Back, rather than tied with it
 * (docs/navigation/overlays.md).
 */

/** What the viewer needs of an attachment: which bytes, their type, a name. */
export type ViewableAttachment = Pick<AttachmentRecord, 'filename' | 'id' | 'mime'>
  & Partial<Pick<AttachmentRecord, 'messageId' | 'knowledgePageId'>> & {
  /** Authorized byte route for provider-owned files that have no stored id. */
  downloadPath?: string
  /** Browser-local authored/generated or user-selected bytes, with no API route. */
  localBlob?: Blob
  /** Keep the portalled filename/content out of page observation and assistant screenshots. */
  privateContent?: boolean
}

// A blob: URL inherits the admin origin, so an uploaded text/html named "x.pdf"
// would execute in this session if its own content-type were trusted. The type
// is pinned instead.
const PDF_MIME = 'application/pdf'

/** True when opening this attachment full-size shows something meaningful. */
export const canViewAttachment = (attachment: ViewableAttachment): boolean =>
  attachmentPreviewKind(attachment) !== 'unsupported'

export const AttachmentViewer = ({
  attachment,
  blocking,
  onClose,
  token,
  actions,
  description,
  downloadErrorMessage,
  onPreviewReady,
}: {
  attachment: ViewableAttachment
  blocking: boolean
  onClose: () => void
  token: string | null
  /** Optional source-owned controls; rendered inside the existing private panel. */
  actions?: ReactNode
  description?: ReactNode
  downloadErrorMessage?: string
  /** Delivery/render readiness only; never a file permission or completeness grant. */
  onPreviewReady?: () => void
}) => {
  const { t } = useTranslation('common')
  const close = useCallback(() => onClose(), [onClose])
  const overlay = useOverlay({
    id: 'attachment-viewer',
    kind: blocking ? 'blocking' : 'modal',
    label: attachment.privateContent ? t('attachment.closePreview')
      : t('attachment.closeNamedPreview', { name: attachment.filename }),
    onClose: close,
    open: true,
  })
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [sourceContext] = useState(readTeamContentContext)

  const kind = attachmentPreviewKind(attachment)
  const text = kind === 'text'
  const path = attachment.downloadPath ?? attachmentPath(attachment.id)
  const [previewAttempt, setPreviewAttempt] = useState(0)

  // Nothing in the admin locks scroll, so the viewer does it itself: without
  // this the page behind keeps scrolling under the backdrop.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  const handleDownload = () => {
    setDownloadError(null)
    setDownloading(true)
    void (attachment.localBlob ? saveDownloadBlob(attachment.localBlob, attachment.filename, sourceContext)
      : downloadAuthedPath(path, attachment.filename, token))
      .catch((error: unknown) => {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null
        setDownloadError(code === 'unsupported' ? 'attachment.downloadUnsupported'
          : code === 'too-large' ? 'attachment.downloadTooLarge' : 'attachment.downloadFailed')
      })
      .finally(() => setDownloading(false))
  }

  const unavailablePreview = (message = t('attachment.previewUnsupported')) => (
    <div className="w-full py-12 text-center text-sm text-[color:var(--tx2)]">
      <p>{message}</p>
      <button className="admin-button admin-button-secondary mt-4 min-h-11" disabled={downloading}
        onClick={handleDownload} type="button">{t('attachment.download')}</button>
    </div>
  )

  return (
    <OverlayPortal>
      {/* Not the shared `Dialog`: it locks page scroll behind the backdrop, which
         the shell does not do. `useOverlay` still gives it the Back registration,
         focus trap, drag-safe scrim and layer every other overlay gets
         (docs/navigation/overview.md §7). */}
      <div
        className={[
          'fixed inset-0 flex items-center justify-center p-4',
          'bg-[var(--scrim-strong)] backdrop-blur-sm',
        ].join(' ')}
        {...overlay.scrimProps}
        onKeyDown={(event) => {
          // Openable from inside the reply panel, which closes itself on a
          // window-level Escape. One keypress must not dismiss both.
          if (event.key === 'Escape') {
            event.stopPropagation()
          }
        }}
        style={overlay.layerStyle}
      >
        <div
          aria-labelledby="attachment-viewer-title"
          aria-modal="true"
          className={[
            'flex max-h-[calc(100dvh-2rem)] w-full max-w-6xl flex-col overflow-hidden',
            'rounded-xl border border-[var(--sep)] bg-[var(--panel)] shadow-2xl',
          ].join(' ')}
          data-testid="attachment-viewer"
          data-nessie-private={attachment.privateContent || undefined}
          ref={overlay.panelRef}
          role="dialog"
          tabIndex={-1}
        >
          <header className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-3 py-2 sm:px-5">
            <h2
              className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--tx)] max-sm:basis-full"
              id="attachment-viewer-title"
            >
              {attachment.filename}
            </h2>
            <div className="attachment-viewer-controls ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
              {actions}
              {attachment.messageId && !attachment.knowledgePageId && !attachment.downloadPath && !attachment.localBlob
                ? <AttachmentSaveToDocs attachmentId={attachment.id} key={attachment.id} /> : null}
              <button
                aria-label={t('attachment.downloadNamed', { name: attachment.filename })}
                className="admin-button admin-button-secondary min-h-11 min-w-11"
                disabled={downloading}
                onClick={handleDownload}
                type="button"
              >
                {downloading ? t('attachment.downloading') : t('attachment.download')}
              </button>
              <button
                aria-label={t('attachment.closePreview')}
                className={[
                  'flex h-11 w-11 items-center justify-center rounded text-[var(--tx3)]',
                  'hover:bg-[var(--overlay)] hover:text-[var(--tx)]',
                ].join(' ')}
                onClick={close}
                type="button"
              >
                ×
              </button>
            </div>
          </header>

          {description ? <div className="grid gap-2 px-5 py-2 text-sm">{description}</div> : null}
          {downloadError ? <p className="px-5 py-2 text-sm text-[color:var(--danger)]" role="alert">
            {downloadError === 'attachment.downloadFailed' && downloadErrorMessage ? downloadErrorMessage : t(downloadError)}
          </p> : null}

          <div
            className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-[var(--scrim)] p-2"
            onLoadedMetadataCapture={onPreviewReady}
            data-testid="attachment-viewer-body"
          >
            {attachment.localBlob ? <LocalAttachmentPreview blob={attachment.localBlob} kind={kind}
              filename={attachment.filename} fallback={unavailablePreview()} /> : text ? (
              <RetryableTextFilePreview downloadPath={path} token={token}
                render={({ text: content, truncated }) => (
                  <div className="w-full">
                    <PreviewReady ready={onPreviewReady} />
                    {truncated ? <p className="px-4 text-sm text-[color:var(--tx2)]">{t('textPreview.truncated')}</p> : null}
                    <pre className="whitespace-pre-wrap break-words p-4 text-sm text-[color:var(--tx)]">{content}</pre>
                  </div>
                )} />
            ) : kind === 'unsupported' ? (
              unavailablePreview()
            ) : kind === 'audio' || kind === 'video' ? (
              <StreamingMediaPreview key={path} path={path} token={token} kind={kind} filename={attachment.filename}
                fallback={unavailablePreview(t('textPreview.unavailable'))} />
            ) : (
              <MediaPreview attachment={attachment} key={`${path}:${previewAttempt}`} path={path} kind={kind}
                retry={() => setPreviewAttempt((attempt) => attempt + 1)} token={token} ready={onPreviewReady} />
            )}
          </div>
        </div>
      </div>
    </OverlayPortal>
  )
}

const PreviewReady = ({ ready }: { ready?: () => void }) => {
  useEffect(() => { ready?.() }, [ready])
  return null
}

const MediaPreview = ({ attachment, path, kind, retry, token, ready }: {
  attachment: ViewableAttachment; path: string; kind: 'image' | 'pdf'; retry: () => void
  token: string | null; ready?: () => void
}) => {
  const { t } = useTranslation('common')
  const source = useAuthedObjectUrlStateFromPath(path, token, kind === 'pdf' ? PDF_MIME : undefined)
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <QueryState errorLabel={t('textPreview.unavailable')} loadingLabel={t('textPreview.loading')}
      query={{ isError: source.error || imageFailed, isLoading: source.loading, refetch: retry }}>
      {() => <ImagePdfPreview kind={kind} url={source.url!} title={attachment.filename}
        onReady={ready} onError={() => setImageFailed(true)} />}
    </QueryState>
  )
}

/**
 * Owns the viewer for a feed. Returns the opener to thread down to message
 * rows and the element to render once at the feed's own level. `blocking` is
 * for an owner that is itself a modal.
 */
export const useAttachmentViewer = (
  token: string | null,
  options: { blocking?: boolean } = {},
) => {
  const [attachment, setAttachment] = useState<ViewableAttachment | null>(null)
  useEffect(() => subscribeTeamContent(() => setAttachment(null)), [])
  const openAttachment = useCallback(
    (next: ViewableAttachment) => setAttachment(next),
    [],
  )

  return {
    openAttachment,
    attachmentViewer: attachment ? (
      <AttachmentViewer
        attachment={attachment}
        blocking={options.blocking ?? false}
        token={token}
        onClose={() => setAttachment(null)}
      />
    ) : null,
  }
}
