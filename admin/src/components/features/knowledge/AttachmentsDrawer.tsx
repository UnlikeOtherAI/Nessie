import { useRef, useState, type RefObject } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph, knowledgeIconForMime } from './knowledge-icons'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { attachmentThumbnailPath, downloadAuthedPath } from '../../../lib/uploads'
import { useAuthedObjectUrlFromPath } from '../../../hooks/useAuthedFile'
import { formatBytes, type UploadProgress } from '../../../lib/upload-xhr'
import {
  kbAttachmentDownloadPath,
  useDeleteAttachment,
  usePageAttachments,
  useUploadPageAttachment,
} from '../../../facades/knowledge/file-hooks'
import type { AttachmentRecord } from '../../../lib/uploads'
import { Sheet } from '../../overlays/Sheet'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { DropZoneOverlay } from '../../shared/DropZoneOverlay'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { firstFileOnly, useFileDrop } from '../../../hooks/useFileDrop'
import { canViewAttachment, useAttachmentViewer } from '../../shared/AttachmentViewer'
import { SectionLabel } from '../../primitives/SectionLabel'

// Attachment list for a document/file detail section, or a sheet for callers that
// need an overlay. Drag-and-drop, a button, and a native picker all upload an
// attachment to the page.
export const AttachmentsDrawer = ({
  canWrite,
  pageId,
  open,
  onClose,
  inline = false,
  pickerRef,
}: {
  canWrite: boolean
  pageId: string
  open: boolean
  onClose: () => void
  /** Keep the same attachment workflow in the document surface or as a sheet. */
  inline?: boolean
  /** Lets the detail action bar open the same native picker used by this list. */
  pickerRef?: RefObject<HTMLInputElement | null>
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { token } = useAuthSession()
  const attachmentsQuery = usePageAttachments(inline || open ? pageId : undefined)
  const upload = useUploadPageAttachment(pageId)
  const remove = useDeleteAttachment(pageId)
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AttachmentRecord | null>(null)
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const { openAttachment, attachmentViewer } = useAttachmentViewer(token)

  const handleFile = (file: File) => {
    setProgress({ loaded: 0, total: file.size, pct: 0 })
    upload.mutate(
      { file, onProgress: setProgress },
      { onSettled: () => setProgress(null) },
    )
  }
  const { isDragging, dropHandlers } = useFileDrop(
    firstFileOnly(handleFile),
    upload.isPending || !canWrite,
  )

  const attachments = attachmentsQuery.data ?? []
  const showInlineSection = attachments.length > 0 || attachmentsQuery.isError

  const attachmentList = inline ? (
    <QueryState
      className="py-6"
      errorLabel={t('attachmentsLoadError')}
      loadingLabel={t('attachmentsLoading')}
      query={attachmentsQuery}
    >
      {() => (
        <div className={layout === 'grid'
          ? 'grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3'
          : 'flex flex-col divide-y divide-[color:var(--sep)]'}>
          {attachments.map((attachment) => (
            <AttachmentCard
              attachment={attachment}
              key={attachment.id}
              layout={layout}
              onDelete={() => setPendingDelete(attachment)}
              onDownload={() => void downloadAuthedPath(
                kbAttachmentDownloadPath(attachment.id), attachment.filename, token,
              )}
              onPreview={() => openAttachment(attachment)}
              canDelete={canWrite}
              token={token}
            />
          ))}
        </div>
      )}
    </QueryState>
  ) : null

  return (
    inline ? (
      <>
      {canWrite ? <input className="hidden" onChange={(event) => {
        const file = event.target.files?.[0]
        if (file) handleFile(file)
        event.target.value = ''
      }} disabled={upload.isPending} ref={pickerRef ?? inputRef} type="file" /> : null}
      {showInlineSection ? <section
        aria-labelledby="knowledge-attachments-title"
        className="relative mt-8 border-t border-[color:var(--sep)] pt-6"
        id="knowledge-page-attachments"
        tabIndex={-1}
        {...dropHandlers}
      >
        <DropZoneOverlay active={isDragging} progressPct={progress?.pct} uploading={upload.isPending} />
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <SectionLabel as="h2" className="flex-1" id="knowledge-attachments-title" size="2xs">
            {t('attachmentsCount', { count: attachments.length })}
          </SectionLabel>
          <div aria-label={t('attachmentLayout')} className="flex items-center gap-1" role="group">
            <button
              aria-label={t('listView')}
              aria-pressed={layout === 'list'}
              className="flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] aria-pressed:bg-[color:var(--accent-soft)]"
              onClick={() => setLayout('list')}
              type="button"
            ><KnowledgeGlyph className="h-4 w-4" icon={KNOWLEDGE_ICONS.list} /></button>
            <button
              aria-label={t('gridView')}
              aria-pressed={layout === 'grid'}
              className="flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] aria-pressed:bg-[color:var(--accent-soft)]"
              onClick={() => setLayout('grid')}
              type="button"
            ><KnowledgeGlyph className="h-4 w-4" icon={KNOWLEDGE_ICONS.grip} /></button>
          </div>
        </div>
        {attachmentList}
      </section> : null}
      {attachmentViewer}
        <ConfirmDialog
          body={pendingDelete ? t('attachmentDeleteBody', { filename: pendingDelete.filename }) : undefined}
          confirmLabel={t('delete')}
          destructive
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            if (!pendingDelete) return
            const attachment = pendingDelete
            setPendingDelete(null)
            remove.mutate(attachment.id)
          }}
          open={pendingDelete !== null}
          pending={remove.isPending}
          title={t('deleteAttachmentQuestion')}
        />
      </>
    ) : <Sheet onClose={onClose} open={open} side="right" size="sm" title={t('attachments')}>
      <div
        className={[
          'flex h-full w-full min-h-0 flex-col border-l border-[color:var(--sep)]',
          'bg-[color:var(--main)] shadow-[-12px_0_40px_var(--scrim)]',
        ].join(' ')}
      >
        <div className="flex h-[var(--page-header-height)] flex-shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-4">
          <h3 className="flex-1 text-sm font-semibold text-[color:var(--tx)]">
            {t('attachmentsCount', { count: attachments.length })}
          </h3>
          <button
            aria-label={t('closeAttachments')}
            className="flex h-7 w-7 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)]"
            onClick={onClose}
            type="button"
          >
            <KnowledgeGlyph className="h-4 w-4" icon={KNOWLEDGE_ICONS.x} />
          </button>
        </div>

        <div className="relative flex-1 overflow-y-auto p-3" {...dropHandlers}>
          <DropZoneOverlay
            active={isDragging}
            progressPct={progress?.pct}
            uploading={upload.isPending}
          />
          <QueryState
            className="py-6"
            emptyLabel={
              canWrite ? t('noAttachmentsWritable') : t('noAttachments')
            }
            errorLabel={t('attachmentsLoadError')}
            isEmpty={attachments.length === 0}
            loadingLabel={t('attachmentsLoading')}
            query={attachmentsQuery}
          >
            {() => (
              <RowList>
                {attachments.map((attachment) => (
                  <Row
                    key={attachment.id}
                    leading={
                      <KnowledgeGlyph
                        className="h-4 w-4 text-[color:var(--tx3)]"
                        fixedWidth
                        icon={knowledgeIconForMime(attachment.mime)}
                      />
                    }
                    subtitle={formatBytes(Number(attachment.sizeBytes))}
                    title={attachment.filename}
                    trailing={
                      <>
                        <button
                          aria-label={t('downloadAttachmentNamed', { filename: attachment.filename })}
                          className="flex h-7 w-7 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)]"
                          onClick={() =>
                            void downloadAuthedPath(
                              kbAttachmentDownloadPath(attachment.id),
                              attachment.filename,
                              token,
                            )
                          }
                          type="button"
                        >
                          <KnowledgeGlyph className="h-3.5 w-3.5" icon={KNOWLEDGE_ICONS.download} />
                        </button>
                        {canWrite ? (
                          <button
                            aria-label={t('deleteAttachmentNamed', { filename: attachment.filename })}
                            className="flex h-7 w-7 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--danger-text)]"
                            onClick={() => setPendingDelete(attachment)}
                            type="button"
                          >
                            <KnowledgeGlyph className="h-3.5 w-3.5" icon={KNOWLEDGE_ICONS.trash} />
                          </button>
                        ) : null}
                      </>
                    }
                  />
                ))}
              </RowList>
            )}
          </QueryState>
        </div>

        {canWrite ? <div className="flex-shrink-0 border-t border-[color:var(--sep)] p-3">
          <button
            className="admin-button admin-button-primary admin-button-compact w-full"
            disabled={upload.isPending}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {upload.isPending ? t('uploadingPercent', { percent: progress?.pct ?? 0 }) : t('addAttachment')}
          </button>
          <input
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) handleFile(file)
              event.target.value = ''
            }}
            ref={inputRef}
            type="file"
          />
        </div> : null}

        <ConfirmDialog
          body={pendingDelete ? t('attachmentDeleteBody', { filename: pendingDelete.filename }) : undefined}
          confirmLabel={t('delete')}
          destructive
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            if (!pendingDelete) return
            const attachment = pendingDelete
            setPendingDelete(null)
            remove.mutate(attachment.id)
          }}
          open={pendingDelete !== null}
          pending={remove.isPending}
          title={t('deleteAttachmentQuestion')}
        />
      </div>
    </Sheet>
  )
}

const AttachmentCard = ({
  attachment,
  canDelete,
  layout,
  onDelete,
  onDownload,
  onPreview,
  token,
}: {
  attachment: AttachmentRecord
  canDelete: boolean
  layout: 'grid' | 'list'
  onDelete: () => void
  onDownload: () => void
  onPreview: () => void
  token: string | null
}) => {
  const { t } = useTranslation('knowledgeContent')
  const thumbnail = useAuthedObjectUrlFromPath(
    attachment.hasThumbnail ? attachmentThumbnailPath(attachment.id) : null,
    token,
  )
  const hasPreview = canViewAttachment(attachment)
  const extension = /\.([^.]+)$/.exec(attachment.filename)?.[1]
  const type = attachment.mime === 'application/pdf'
    ? 'PDF'
    : extension?.toUpperCase() ?? attachment.mime.split('/')[0]?.toUpperCase() ?? 'FILE'
  return (
    <article className={layout === 'grid'
      ? 'min-w-0 overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)]'
      : 'flex min-w-0 items-center gap-3 py-3 first:pt-0 last:pb-0'}>
      {layout === 'grid' ? (
        <button
          aria-label={hasPreview ? t('viewAttachmentNamed', { filename: attachment.filename }) : attachment.filename}
          className="flex h-32 w-full items-center justify-center overflow-hidden bg-[color:var(--scrim)]"
          disabled={!hasPreview}
          onClick={onPreview}
          type="button"
        >
          {thumbnail ? <img alt="" className="h-full w-full object-contain" src={thumbnail} /> : (
            <KnowledgeGlyph className="h-8 w-8 text-[color:var(--tx3)]" icon={knowledgeIconForMime(attachment.mime)} />
          )}
        </button>
      ) : hasPreview ? (
        <button aria-label={t('viewAttachmentNamed', { filename: attachment.filename })} className="h-14 w-14 shrink-0 overflow-hidden rounded bg-[color:var(--scrim)]" onClick={onPreview} type="button">
          <img alt="" className="h-full w-full object-cover" src={thumbnail ?? undefined} />
        </button>
      ) : (
        <KnowledgeGlyph className="h-5 w-5 shrink-0 text-[color:var(--tx3)]" icon={knowledgeIconForMime(attachment.mime)} />
      )}
      <div className={layout === 'grid' ? 'min-w-0 px-3 py-2' : 'min-w-0 flex-1'}>
        <p className="truncate text-sm font-medium text-[color:var(--tx)]" title={attachment.filename}>{attachment.filename}</p>
        <p className="text-xs text-[color:var(--tx3)]">{type} · {formatBytes(Number(attachment.sizeBytes))}</p>
      </div>
      <div className={layout === 'grid' ? 'flex items-center justify-end gap-1 border-t border-[color:var(--sep)] px-2 py-1' : 'ml-auto flex items-center gap-1'}>
        {hasPreview && layout === 'list' ? (
          <button aria-label={t('previewAttachmentNamed', { filename: attachment.filename })} className="flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)]" onClick={onPreview} type="button"><KnowledgeGlyph className="h-3.5 w-3.5" icon={KNOWLEDGE_ICONS.eye} /></button>
        ) : null}
        <button aria-label={t('downloadAttachmentNamed', { filename: attachment.filename })} className="flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)]" onClick={onDownload} type="button"><KnowledgeGlyph className="h-3.5 w-3.5" icon={KNOWLEDGE_ICONS.download} /></button>
        {canDelete ? <button aria-label={t('deleteAttachmentNamed', { filename: attachment.filename })} className="flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--danger-text)]" onClick={onDelete} type="button"><KnowledgeGlyph className="h-3.5 w-3.5" icon={KNOWLEDGE_ICONS.trash} /></button> : null}
      </div>
    </article>
  )
}
