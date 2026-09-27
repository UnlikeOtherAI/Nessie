import { useRef, useState } from 'react'
import { KNOWLEDGE_ICONS } from './knowledge-icons'
import { useTranslation } from 'react-i18next'
import { toFormErrors } from '../../../facades/forms/form-errors'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { QueryState } from '../../shared/QueryState'
import { AgentDraftBadge } from './AgentDraftBadge'
import { BacklinksPanel } from './backlinks/BacklinksPanel'
import { CommentsSection } from './comments/CommentsSection'
import { KnowledgePane } from './KnowledgePane'
import { PageNotesLayer } from './notes/PageNotesLayer'
import { isAgentDraft, pageStatusPillTone } from './page-status'
import { ReviewPanel } from './ReviewPanel'
import { AttachmentsDrawer } from './AttachmentsDrawer'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

type PagePreviewProps = {
  // The on-demand full-body fetch (the pages list omits bodies): loading gets
  // the shared line, a failure gets Retry, success renders the body below.
  bodyQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  breadcrumbPages: KnowledgePageRecord[]
  archivePending?: boolean
  canWrite: boolean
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
  publishPending?: boolean
  spaceName: string
}

export const PagePreview = ({
  bodyQuery,
  breadcrumbPages,
  archivePending,
  canWrite,
  onBack,
  onArchive,
  onBrowseRoot,
  onEdit,
  onOpenHistory,
  onOpenBreadcrumb,
  onPublish,
  page,
  publishPending,
  spaceName,
}: PagePreviewProps) => {
  const { t } = useTranslation('knowledgeContent')
  const commentsComposerRef = useRef<HTMLTextAreaElement>(null)
  const attachmentPickerRef = useRef<HTMLInputElement>(null)
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const focusComments = () => {
    commentsComposerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    commentsComposerRef.current?.focus()
  }
  const detailActions: PageHeaderAction[] = [
    ...(canWrite
      ? [{
          outlineIcon: KNOWLEDGE_ICONS.pencil,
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
          outlineIcon: KNOWLEDGE_ICONS.paperclip,
          id: 'add-attachment',
          label: t('addAttachment'),
          onSelect: () => attachmentPickerRef.current?.click(),
          priority: 110,
        } satisfies PageHeaderAction]
      : []),
    {
      compact: true,
      outlineIcon: KNOWLEDGE_ICONS.history,
      id: 'history',
      label: t('history'),
      onSelect: onOpenHistory,
      priority: 40,
      title: t('versionHistory'),
    },
    ...(canWrite
      ? [{
          compact: true,
          outlineIcon: KNOWLEDGE_ICONS.ellipsis,
          id: 'document-actions',
          items: [{
            disabled: archivePending,
            outlineIcon: KNOWLEDGE_ICONS.archive,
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
    ...(canWrite && page.status !== 'published'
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
      bottomActionLabel={t('moreDocumentActions')}
      bottomActions={detailActions}
      onBack={onBack}
      title={page.title}
    >
      <>
        <div className="kb-reader mx-auto my-8 w-full max-w-3xl rounded-xl px-8 py-8 shadow-sm">
        <nav aria-label={t('pageBreadcrumbs')} className="mb-5 flex flex-wrap items-center gap-1 text-xs text-[color:var(--tx3)]">
          <button className="hover:text-[color:var(--tx)]" onClick={onBrowseRoot} type="button">
            {spaceName}
          </button>
          {breadcrumbPages.map((breadcrumb) => (
            <span className="flex items-center gap-1" key={breadcrumb.id}>
              <span aria-hidden="true">/</span>
              <button
                className="hover:text-[color:var(--tx)]"
                onClick={() => onOpenBreadcrumb(breadcrumb.id)}
                type="button"
              >
                {breadcrumb.title}
              </button>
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
          canWrite={canWrite}
          onPublish={onPublish}
          onRequestChanges={focusComments}
          page={page}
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

        <div className="mt-6">
          <QueryState
            errorLabel={t('pageLoadError')}
            loadingLabel={t('loading')}
            query={bodyQuery}
          >
            {() =>
              page.latestVersion?.body ? (
                <PageNotesLayer
                  body={page.latestVersion.body}
                  canWrite={canWrite}
                  pageId={page.id}
                  versionId={page.latestVersion.id}
                />
              ) : (
                <p className="text-sm text-[color:var(--tx3)]">
                  {canWrite ? t('noContentEditable') : t('noContent')}
                </p>
              )
            }
          </QueryState>
        </div>

        <BacklinksPanel pageId={page.id} />
        <AttachmentsDrawer
          canWrite={canWrite}
          inline
          onClose={() => undefined}
          open
          pageId={page.id}
          pickerRef={attachmentPickerRef}
        />
        <div className="mt-8 border-t border-[color:var(--sep)] pt-6" id="knowledge-page-comments">
        <CommentsSection canResolve={canWrite} composerRef={commentsComposerRef} pageId={page.id} />
        </div>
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
