import './kb-prose.css'
import { useRef, useState } from 'react'

import { useTranslation } from 'react-i18next'
import { toFormErrors } from '../../../facades/forms/form-errors'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useCollaborationPresence } from '../../shared/presence/useCollaborationPresence'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { PresenceStrip, hasPresenceToShow } from '../../shared/presence/PresenceStrip'
import { QueryState } from '../../shared/QueryState'
import { AgentDraftBadge } from './AgentDraftBadge'
import { DocumentPresenceMarks } from './presence/DocumentPresenceMarks'
import { useDocumentAnchor } from './presence/useDocumentAnchor'
import { LinkedFromPages } from './backlinks/LinkedFromPages'
import { RelatedPanel } from '../../shared/RelatedPanel'
import { DocumentActivity } from './DocumentActivity'
import { CommentsSection } from './comments/CommentsSection'
import { KnowledgePane } from './KnowledgePane'
import { DocxImportNotice } from './DocxImportNotice'
import { DocumentBody } from './DocumentBody'
import { isDeepWaterReport } from '../../../lib/research-report'
import { isAgentDraft, pageStatusPillTone } from './page-status'
import { ReviewPanel } from './ReviewPanel'
import { AttachmentsDrawer } from './AttachmentsDrawer'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

type PagePreviewProps = {
  // The on-demand full-body fetch (the pages list omits bodies): loading gets
  // the shared line, a failure gets Retry, success renders the body below.
  bodyQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  breadcrumbPages: KnowledgePageRecord[]
  canManagePage?: boolean
  archivePending?: boolean
  canWrite: boolean
  screen?: boolean
  hideNavigation?: boolean
  // On a phone the team owns the doorway through the local-back
  // registry and passes no onBack; wider layouts keep the pane's own Back.
  onBack?: () => void
  onArchive: () => Promise<void>
  onBrowseRoot: () => void
  onEdit: () => void
  onOpenHistory: () => void
  onOpenBreadcrumb: (pageId: string) => void
  onPublish: () => void
  page: KnowledgePageRecord
  projectBodySharingAvailable?: boolean
  publishPending?: boolean
  spaceName: string
}

export const PagePreview = ({
  bodyQuery,
  breadcrumbPages,
  archivePending,
  canWrite: writeAllowed,
  canManagePage = writeAllowed,
  hideNavigation = false,
  onBack,
  onArchive,
  onBrowseRoot,
  onEdit,
  onOpenHistory,
  onOpenBreadcrumb,
  onPublish,
  page,
  screen = false,
  projectBodySharingAvailable,
  publishPending,
  spaceName,
}: PagePreviewProps) => {
  const { t } = useTranslation('knowledgeContent')
  const canWrite = writeAllowed && !page.publishedReadOnly
  const commentsComposerRef = useRef<HTMLTextAreaElement>(null)
  const attachmentPickerRef = useRef<HTMLInputElement>(null)
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  // State, not a ref: the marks and the anchor walk measure the body element,
  // and a ref assignment schedules no render to hand it to them.
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const presence = useCollaborationPresence({
    canWrite,
    lane: 'own',
    location: useDocumentAnchor({ container: body, mode: 'viewing' }),
    resourceId: page.id,
    surface: 'document',
  })
  const focusComments = () => {
    commentsComposerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    commentsComposerRef.current?.focus()
  }
  const detailActions: PageHeaderAction[] = [
    ...(canWrite
      ? [{
          icon: 'pencil',
          id: 'edit',
          label: t('edit'),
          onSelect: onEdit,
          primary: true,
          priority: 120,
          title: t('editDocument'),
        } satisfies PageHeaderAction]
      : []),
    ...(canWrite
      ? [{
          icon: 'paperclip',
          id: 'add-attachment',
          label: t('addAttachment'),
          onSelect: () => attachmentPickerRef.current?.click(),
          priority: 110,
        } satisfies PageHeaderAction]
      : []),
    ...(!page.publishedReadOnly ? [{
      compact: true,
      icon: 'history',
      id: 'history',
      label: t('history'),
      onSelect: onOpenHistory,
      priority: 40,
      title: t('versionHistory'),
    } satisfies PageHeaderAction] : []),
    ...(canWrite && canManagePage
      ? [{
          compact: true,
          icon: 'ellipsis',
          id: 'document-actions',
          items: [{
            disabled: archivePending,
            icon: 'archive',
            id: 'archive-page',
            label: t('archiveDocument'),
            onSelect: () => {
              setArchiveError(null)
              setArchiveConfirmOpen(true)
            },
          }],
          kind: 'menu',
          label: t('moreDocumentActions'),
          priority: 10,
          title: t('moreDocumentActions'),
        } satisfies PageHeaderAction]
      : []),
    ...(canWrite && canManagePage && page.status !== 'published'
      ? [{
          disabled: publishPending,
          id: 'publish',
          label: t('publish'),
          onSelect: onPublish,
          priority: 100,
        } satisfies PageHeaderAction]
      : []),
  ]

  return (
    <KnowledgePane
        shareDocument={page ?? undefined}
      bottomActionLabel={t('moreDocumentActions')}
      bottomActions={detailActions}
      hideNavigation={hideNavigation}
      onBack={onBack}
      screen={screen}
      title={page.title}
      titleAside={hasPresenceToShow(presence) ? <PresenceStrip presence={presence} /> : undefined}
    >
      <>
        <div className={`kb-reader mx-auto my-8 w-full rounded-xl px-4 py-8 sm:px-8 ${isDeepWaterReport(page.metadata) ? 'max-w-6xl' : 'max-w-3xl'}`}>
        <nav aria-label={t('pageBreadcrumbs')} className="mb-5 flex flex-wrap items-center gap-1 text-xs text-[color:var(--tx3)]">
          {hideNavigation ? <span>{spaceName}</span> : (
            <button className="hover:text-[color:var(--tx)]" onClick={onBrowseRoot} type="button">
              {spaceName}
            </button>
          )}
          {breadcrumbPages.map((breadcrumb) => (
            <span className="flex items-center gap-1" key={breadcrumb.id}>
              <span aria-hidden="true">/</span>
              {hideNavigation ? <span>{breadcrumb.title}</span> : (
                <button
                  className="hover:text-[color:var(--tx)]"
                  onClick={() => onOpenBreadcrumb(breadcrumb.id)}
                  type="button"
                >
                  {breadcrumb.title}
                </button>
              )}
            </span>
          ))}
          <span aria-hidden="true">/</span>
          <span aria-current="page" className="text-[color:var(--tx2)]">{page.title}</span>
        </nav>
        <div className="flex items-center gap-2">
          {page.status !== 'published' ? (
            <Pill size="sm" tone={pageStatusPillTone[page.status]}>
              {page.status}
            </Pill>
          ) : null}
          {isAgentDraft(page) ? <AgentDraftBadge /> : null}
        </div>
        <h1 className="kb-document-title mt-3">{page.title}</h1>
        <ReviewPanel
          canWrite={canWrite && canManagePage}
          onPublish={onPublish}
          onRequestChanges={focusComments}
          page={page}
          projectBodySharingAvailable={projectBodySharingAvailable}
          publishPending={publishPending}
        />
        {page.labels.length ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {page.labels.map((label) => (
              <Pill key={label} radius="chip" tone="muted" uppercase={false}>
                {label}
              </Pill>
            ))}
          </div>
        ) : null}

        <DocxImportNotice page={page} />
        <div className="relative mt-6" ref={setBody}>
          <QueryState
            errorLabel={t('pageLoadError')}
            loadingLabel={t('loading')}
            query={bodyQuery}
          >
            {() =>
              page.latestVersion?.body ? (
                <DocumentBody canWrite={canWrite} page={page} />
              ) : (
                <p className="text-sm text-[color:var(--tx3)]">
                  {canWrite ? t('noContentEditable') : t('noContent')}
                </p>
              )
            }
          </QueryState>
          <DocumentPresenceMarks
            container={body}
            participants={presence.participants}
            registerScrollTo={presence.registerScrollTo}
          />
        </div>

        {!page.publishedReadOnly ? <>
        <DocumentActivity pageId={page.id} />
        <div className="mt-8 grid gap-3">
          <LinkedFromPages pageId={page.id} />
          <RelatedPanel groups={['document.tickets']} seed={{ kind: 'document', id: page.id }} />
        </div>
        <AttachmentsDrawer
          canWrite={canWrite}
          inline
          onClose={() => undefined}
          open
          pageId={page.id}
          pickerRef={attachmentPickerRef}
        />
        <div className="mt-8 border-t border-[color:var(--sep)] pt-6" id="knowledge-page-comments">
        <CommentsSection canResolve={canWrite} composerRef={commentsComposerRef}
          pageId={page.id} projectId={page.projectId} />
        </div>
        </> : null}
        </div>
      </>
      <ConfirmDialog
        body={
          <>
            <p>{t('archiveDocumentBody')}</p>
            {archiveError ? (
              <p className="mt-2 text-[color:var(--danger-text)]" role="alert">{archiveError}</p>
            ) : null}
          </>
        }
        confirmLabel={archivePending ? t('archiving') : t('archiveDocument')}
        destructive
        onCancel={() => {
          setArchiveConfirmOpen(false)
          setArchiveError(null)
        }}
        onConfirm={() => {
          setArchiveError(null)
          void onArchive()
            .then(() => setArchiveConfirmOpen(false))
            .catch((error: unknown) => {
              setArchiveError(toFormErrors(error).formError ?? t('archiveError'))
            })
        }}
        open={archiveConfirmOpen}
        pending={archivePending}
        title={t('archiveConfirmTitle', { title: page.title })}
      />
    </KnowledgePane>
  )
}
