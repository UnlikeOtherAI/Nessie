import { Skeleton } from '../../primitives/Skeleton'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useViewerDownload } from '../../../hooks/useViewerDownload'
import { useAuthedObjectUrlStateFromPath } from '../../../hooks/useAuthedFile'
import { useCollaborationPresence } from '../../shared/presence/useCollaborationPresence'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { PresenceStrip, hasPresenceToShow } from '../../shared/presence/PresenceStrip'
import { DocumentPresenceMarks } from './presence/DocumentPresenceMarks'
import { useDocumentAnchor } from './presence/useDocumentAnchor'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { RetryableTextFilePreview } from '../../shared/TextFilePreview'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { CommentsSection } from './comments/CommentsSection'
import { CommentsSheet } from './comments/CommentsSheet'
import { isArchiveFilename, isMarkdownFilename, isSpreadsheetSourceFilename, previewKindForFilename } from '../../shared/file-icons'
import { KnowledgePane } from './KnowledgePane'
import { useWorkbookFilePreview } from './WorkbookFilePreview'
import { AttachmentsDrawer } from './AttachmentsDrawer'
import { useKnowledge } from './KnowledgeProvider'

const PdfPreview = lazyDoorway(
  () => import('../../shared/PdfPreview').then((module) => module.PdfPreview),
)
const MarkdownFileEditorDialog = lazyDoorway(
  () => import('./MarkdownFileEditorDialog').then((module) => module.MarkdownFileEditorDialog),
)
const ArchiveContentsDialog = lazyDoorway(
  () => import('./ArchiveContentsDialog').then((module) => module.ArchiveContentsDialog),
)
const HtmlFileViewer = lazyDoorway(
  () => import('./HtmlFileViewer').then((module) => module.HtmlFileViewer),
)
import type { PageHeaderAction, PageHeaderMenuItem } from '../../shared/ResponsivePageHeader'
import { taskSetCreatePath, taskSetSourceFormat } from '../../../navigation/task-sets'
import { classifyUpload } from '@nessie/schemas'
import { tableImportFromDocumentPath } from '../tables/transfer/import-address'
import { isImportableName } from '../tables/transfer/import-failure'
import { useTablesEnabled } from '../tables/useTablesEnabled'
import { useDocumentContentController } from '../../../facades/knowledge/document-content'
import { StreamingMediaPreview } from '../../shared/StreamingMediaPreview'
import { ReadableFilePagination, ReadableFilePreview } from './ReadableFilePreview'

// Which filenames can become a workbook is `file-icons.ts`'s answer, because
// the Finder's file-row menu asks the same question and two spellings of it
// would let the header and the menu disagree about one file.
export { isSpreadsheetSourceFilename }

type FileNodeViewerProps = {
  canWrite: boolean
  screen?: boolean
  hideNavigation?: boolean
  page: KnowledgePageRecord
  // On a phone the team owns the doorway through the local-back
  // registry and passes no onBack; wider layouts keep the pane's own Back.
  onBack?: () => void
  onOpenHistory: () => void
  /**
   * Builds a spreadsheet document from this file, beside it. The original file
   * node is kept — converting is additive, so a person who wanted the file can
   * still download the bytes they uploaded.
   */
  onOpenAsSpreadsheet?: () => void
  /** One autosave of the HTML workbench; `seal` ends the sitting. Resolves to the version written. */
  onSaveHtml?: (html: string, baseVersionId: string, seal: boolean, baseDraftRevision: number) =>
    Promise<{ id: string; versionNumber?: number; draftRevision?: number }>
  /** One autosave of the Markdown editor; `version` seals the sitting. Resolves to the version written. */
  onSaveMarkdown?: (markdown: string, baseVersionId: string, version: boolean, baseDraftRevision: number) =>
    Promise<{ id: string; draftRevision?: number }>
  onUploadVersion: () => void
}

export const FileNodeViewer = ({
  canWrite,
  hideNavigation = false,
  page,
  screen = false,
  onBack,
  onOpenAsSpreadsheet,
  onOpenHistory,
  onSaveMarkdown,
  onSaveHtml,
  onUploadVersion,
}: FileNodeViewerProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: commonT } = useTranslation('common')
  const { openPageDeepLink, pages } = useKnowledge()
  const navigate = useOpenRoute()
  const tablesEnabled = useTablesEnabled()
  const { t: tables } = useTranslation('tablesTransfer')
  const { token } = useAuthSession()
  const version = page.latestVersion
  const workbookFile = /\.xlsx$/i.test(page.title) && !version?.sourceContentHash
  const workbookPreview = useWorkbookFilePreview(workbookFile ? page.id : undefined,
    workbookFile ? version ?? undefined : undefined, { page, canWrite })
  const titlePreviewKind = previewKindForFilename(page.title)
  // A verified canonical projection is authoritative even after the display
  // title is renamed to another extension (or has no extension).
  const previewKind = version?.sourceContentHash ? 'text' : titlePreviewKind
  const documentKind = classifyUpload(page.title, 'application/octet-stream')
  // An original workbook has its own sheet preview; the readable-text pager is for everything else.
  const documentPreview = !workbookFile && !version?.sourceContentHash
    && (documentKind === 'docx' || documentKind === 'document'
      || previewKind === null && !isArchiveFilename(page.title))
  const readableFile = useDocumentContentController(page.id, version?.id, version?.draftRevision, documentPreview)
  // A `.md` file node is a document that happens to be stored as a file — a
  // streamed document saves exactly this way — so it renders as markdown
  // through the message renderer (not TipTap, which owns *editing* documents).
  // Remote images are never fetched: the bytes may be model-authored.
  const markdownPreview = previewKind === 'text'
    && (Boolean(version?.sourceContentHash) || isMarkdownFilename(page.title))
  const htmlPreview = /\.html?$/i.test(page.title) && !version?.sourceContentHash
  // An HTML file is worked on in the whole pane. Its actions go in the header, where a wireframe's
  // are, so no bar floats over the page. Its comments and attachments open beside it: anything below
  // would let the page being designed scroll its own tools out of view.
  const studio = Boolean(htmlPreview && version?.attachmentId)
  // A markdown file node is a document surface for presence too: it is the
  // page `kb_document_edit` writes into, so the agent's section and the
  // people reading it show here as on any document (collaboration-presence.md).
  const [markdownBody, setMarkdownBody] = useState<HTMLDivElement | null>(null)
  const presence = useCollaborationPresence({
    canWrite,
    lane: 'own',
    location: useDocumentAnchor({ container: markdownBody, mode: 'viewing' }),
    resourceId: markdownPreview ? page.id : undefined,
    surface: 'document',
  })
  const [htmlPreviewOpen, setHtmlPreviewOpen] = useState(false)
  const [htmlPreviewReady, setHtmlPreviewReady] = useState(false)
  const [markdownEditorOpen, setMarkdownEditorOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(() => isArchiveFilename(page.title))
  const attachmentPickerRef = useRef<HTMLInputElement>(null)
  const [beside, setBeside] = useState<'attachments' | 'comments' | null>(null)
  const [markdownEditorBase, setMarkdownEditorBase] = useState<{ id: string; draftRevision?: number } | null>(null)
  // Pin the PDF preview blob's MIME to application/pdf so a file with an
  // attacker-controlled content-type (e.g. text/html bytes named "x.pdf") can
  // never render as executable HTML in the same-origin iframe. Image previews
  // keep the server type (<img> can't execute scripts); text renders as a <pre>.
  const previewMime = previewKind === 'pdf' ? 'application/pdf' : undefined
  const downloadPath = version ? versionDownloadPath(page.id, version.id, version.draftRevision) : null
  const { downloading, downloadError, handleDownload } = useViewerDownload(downloadPath, page.title, token)
  const downloadProps = {
    disabled: !downloadPath || downloading, icon: 'download',
    label: downloading ? commonT('attachment.downloading') : t('download'), onSelect: handleDownload,
  } as const
  // Image/PDF preview via an object URL; text/config render as plain text (a
  // <pre>, never an iframe — so the file's bytes can't run scripts). Binaries
  // stay download-only.
  const preview = useAuthedObjectUrlStateFromPath(
    (previewKind === 'image' ||
      previewKind === 'pdf') &&
      downloadPath
      ? downloadPath
      : null,
    token,
    // Only the PDF iframe needs a pinned MIME; <img>/<video>/<audio> can't execute
    // scripts, so they keep the server's media type for correct codec selection.
    previewMime,
  )
  const previewUrl = preview.url
  const unavailablePreview = (message = t('noInlinePreview')) => (
    <EmptyState className="text-center" action={
      <button className="admin-button admin-button-secondary min-h-11" disabled={downloadProps.disabled}
        onClick={handleDownload} type="button">
        {downloadProps.label}
      </button>
    }>{message}</EmptyState>
  )
  const detailActions: PageHeaderAction[] = [
    ...(canWrite
      ? [{
          icon: 'paperclip',
          id: 'add-attachment',
          label: t('addAttachment'),
          onSelect: () => attachmentPickerRef.current?.click(),
          priority: 110,
        } satisfies PageHeaderAction]
      : []),
    {
      compact: true,
      icon: 'history',
      id: 'history',
      label: t('history'),
      onSelect: onOpenHistory,
      priority: 50,
      title: t('versionHistory'),
    },
    ...(canWrite
      ? [{
          compact: true,
          icon: 'upload',
          id: 'upload-version',
          label: t('uploadNewVersion'),
          onSelect: onUploadVersion,
          priority: 40,
          title: t('uploadNewVersion'),
        } satisfies PageHeaderAction]
      : []),
    ...(canWrite && onOpenAsSpreadsheet && isSpreadsheetSourceFilename(page.title)
      ? [{
          compact: true,
          icon: 'spreadsheet',
          id: 'convert-to-spreadsheet',
          label: t('openAsSpreadsheet'),
          onSelect: onOpenAsSpreadsheet,
          priority: 80,
          title: t('openAsSpreadsheet'),
        } satisfies PageHeaderAction]
      : []),
    // A CSV or Excel file becomes a table through the import's second step (Tables, when it is on).
    ...(tablesEnabled && isImportableName(page.title)
      ? [{
          compact: true,
          icon: 'columns',
          id: 'make-table',
          label: tables('documents.makeTable'),
          onSelect: () => navigate(tableImportFromDocumentPath(page.id)),
          priority: 20,
          title: tables('documents.makeTable'),
        } satisfies PageHeaderAction]
      : []),
    ...(canWrite && markdownPreview && downloadPath && onSaveMarkdown
      ? [{
          icon: 'pencil',
          id: 'edit-markdown',
          label: t('edit'),
          onSelect: () => {
            if (!version) return
            setMarkdownEditorBase(version)
            setMarkdownEditorOpen(true)
          },
          primary: true,
          priority: 120,
          title: t('editTextFile'),
        } satisfies PageHeaderAction]
      : []),
    ...(version && workbookFile
      ? [{
          icon: 'spreadsheet',
          id: 'process-workbook',
          label: t('workbook.process'),
          onSelect: () => navigate(taskSetCreatePath({ pageId: page.id, versionId: version.id, format: 'xlsx' })),
          priority: 90,
        } satisfies PageHeaderAction]
      : []),
    ...(version && !workbookFile && taskSetSourceFormat(page.title)
      ? [{
          compact: true,
          icon: 'ellipsis',
          id: 'task-set-actions',
          items: [{
            id: 'process-task-set',
            label: t('processWithBatchJob'),
            onSelect: () => navigate(taskSetCreatePath({
              pageId: page.id, versionId: version.id, format: taskSetSourceFormat(page.title),
            })),
          }],
          kind: 'menu',
          label: t('moreFileActions'),
          priority: 10,
          title: t('moreFileActions'),
        } satisfies PageHeaderAction]
      : []),
    {
      id: 'download',
      ...downloadProps,
      primary: !(canWrite && markdownPreview && downloadPath && onSaveMarkdown),
      priority: 100,
    },
  ]

  const studioActions: PageHeaderAction[] = [
    { compact: true, icon: 'history', id: 'history', label: t('history'), onSelect: onOpenHistory, priority: 50,
      title: t('versionHistory') },
    { icon: 'note', id: 'html-comments', label: t('comments'), onSelect: () => setBeside('comments'), priority: 45 },
  ]
  const studioMenu: PageHeaderMenuItem[] = [
    { icon: 'eye', id: 'preview-html', disabled: !htmlPreviewReady,
      label: t('htmlPreview'), onSelect: () => setHtmlPreviewOpen(true) },
    { icon: 'paperclip', id: 'html-attachments', label: t('attachments'), onSelect: () => setBeside('attachments') },
    ...(canWrite
      ? [{ icon: 'upload', id: 'upload-version', label: t('uploadNewVersion'), onSelect: onUploadVersion } as const]
      : []),
    { id: 'download', ...downloadProps },
  ]

  return (
    <KnowledgePane
      shareDocument={page ?? undefined}
      actions={studio ? studioActions : undefined}
      below={downloadError ? <FormError>{commonT(downloadError)}</FormError> : undefined}
      menu={studio ? studioMenu : undefined}
      bottomActionLabel={t('fileActions')}
      bottomActions={studio ? undefined : detailActions}
      hideNavigation={hideNavigation}
      footer={workbookFile ? workbookPreview.footer
        : documentPreview ? <ReadableFilePagination controller={readableFile} /> : undefined}
      onBack={onBack}
      screen={screen}
      title={page.title}
      titleAside={hasPresenceToShow(presence) ? <PresenceStrip presence={presence} /> : undefined}
    >
      <>
        {/* A PDF is read, not glanced at: it takes the whole pane rather than
            a 70vh box inside a scrolling page, so on a phone the document is
            the screen and on a desktop it is the window's height. */}
        {previewKind === 'pdf' && previewUrl && version?.attachmentId ? (
          <div className="flex h-full min-h-0 flex-col px-[var(--page-gutter)] pb-2 pt-2">
            <PdfPreview title={page.title} url={previewUrl} />
          </div>
        ) : studio && downloadPath ? (
          // A mockup is looked at and worked on, so it takes the whole pane too.
          <div className="h-full min-h-0">
            <HtmlFileViewer
              key={page.id}
              canWrite={canWrite && Boolean(onSaveHtml)}
              downloadPath={downloadPath}
              // The designer's chat stands beside the file for a writer in a browser, as for a wireframe.
              agent={canWrite && Boolean(onSaveHtml)}
              onClosePreview={() => setHtmlPreviewOpen(false)}
              onPreviewReadyChange={setHtmlPreviewReady}
              onOpenFile={(file) => openPageDeepLink({ pageId: file.id, spaceId: file.spaceId })}
              onSave={onSaveHtml}
              page={page}
              pages={pages}
              previewOpen={htmlPreviewOpen}
              token={token}
            />
          </div>
        ) : (
        <div className={`mx-auto my-8 w-full px-4 ${workbookFile ? '' : 'max-w-4xl'}`}>
        {version ? (
          <p className="mb-4 text-xs text-[color:var(--tx3)]">{t('versionNumber', { number: version.versionNumber })}</p>
        ) : null}

        <div className="mt-6">
          {!version?.attachmentId ? (
            <EmptyState>{t('fileNoContent')}</EmptyState>
          ) : workbookFile ? workbookPreview.body : documentPreview ? (
            <ReadableFilePreview controller={readableFile} fallback={unavailablePreview()} />
          ) : previewKind === 'image' && previewUrl ? (
            <img
              alt={page.title}
              className="mx-auto max-h-[70vh] rounded-lg border border-[color:var(--sep)] object-contain"
              src={previewUrl}
            />
          ) : (previewKind === 'audio' || previewKind === 'video') && downloadPath ? (
            <StreamingMediaPreview key={downloadPath} path={downloadPath} token={token}
              kind={previewKind} filename={page.title} fallback={unavailablePreview(commonT('textPreview.unavailable'))} />
          ) : markdownPreview && downloadPath ? (
            <RetryableTextFilePreview
              downloadPath={downloadPath}
              render={({ text, truncated }) => (
                <div
                  className="max-h-[70vh] overflow-auto rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-4"
                  data-testid="markdown-file-preview"
                >
                  <div className="relative" ref={setMarkdownBody}>
                    <MessageMarkdown allowRemoteImages={false} renderInlineText={(inline) => inline}>
                      {text}
                    </MessageMarkdown>
                    <DocumentPresenceMarks
                      container={markdownBody}
                      participants={presence.participants}
                      registerScrollTo={presence.registerScrollTo}
                    />
                  </div>
                  {truncated ? (
                    <p className="mt-3 text-xs text-[color:var(--tx3)]">
                      {t('previewTruncated')}
                    </p>
                  ) : null}
                </div>
              )}
              token={token}
            />
          ) : previewKind === 'text' && downloadPath ? (
            <RetryableTextFilePreview
              downloadPath={downloadPath}
              render={({ text, truncated }) => (
                <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-4 font-mono text-xs leading-relaxed text-[color:var(--tx)]">
                  {text}
                  {truncated ? `\n\n${t('previewTruncated')}` : ''}
                </pre>
              )}
              token={token}
            />
          ) : isArchiveFilename(page.title) && version ? (
            <button className="admin-button admin-button-secondary" onClick={() => setArchiveOpen(true)} type="button">
              {t('viewArchiveContents')}
            </button>
          ) : preview.error ? unavailablePreview(commonT('textPreview.unavailable')) : preview.loading ? (
            <Skeleton className="p-4" label={t('loadingPreview')} variant="detail" />
          ) : (
            unavailablePreview()
          )}
        </div>

        </div>
        )}
        {studio ? <>
          <AttachmentsDrawer canWrite={canWrite} onClose={() => setBeside(null)} open={beside === 'attachments'}
            pageId={page.id} />
          <CommentsSheet canResolve={canWrite} onClose={() => setBeside(null)} open={beside === 'comments'}
            pageId={page.id} projectId={page.projectId} />
        </> : <>
        <div className="mx-auto w-full max-w-4xl px-4">
        <AttachmentsDrawer
          canWrite={canWrite}
          inline
          onClose={() => undefined}
          open
          pageId={page.id}
          pickerRef={attachmentPickerRef}
        />
        </div>
        <div className="mx-auto mt-8 w-full max-w-4xl border-t border-[color:var(--sep)] px-4 pt-6">
        <CommentsSection canResolve={canWrite} pageId={page.id} projectId={page.projectId} />
        </div>
        </>}
      </>
      {markdownEditorOpen && markdownEditorBase && onSaveMarkdown ? (
        <MarkdownFileEditorDialog
          baseVersion={markdownEditorBase}
          filename={page.title}
          onClose={() => {
            setMarkdownEditorOpen(false)
            setMarkdownEditorBase(null)
          }}
          onSave={onSaveMarkdown}
          pageId={page.id}
          token={token}
        />
      ) : null}
      {archiveOpen && version ? (
        <ArchiveContentsDialog canWrite={canWrite} onClose={() => setArchiveOpen(false)} open
          onExtracted={(folderId) => openPageDeepLink({ pageId: folderId, spaceId: page.spaceId })}
          pageId={page.id} spaceId={page.spaceId} title={page.title} versionId={version.id}
          draftRevision={version.draftRevision} />
      ) : null}
    </KnowledgePane>
  )
}
