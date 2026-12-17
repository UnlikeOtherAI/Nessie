import { isProjectPublishedBodySharingHome } from '@nessie/schemas'
import { Skeleton } from '../../primitives/Skeleton'
import { lazy, Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUploadFileVersion } from '../../../facades/knowledge/file-hooks'
import { useConvertToSpreadsheet } from '../../../facades/knowledge/spreadsheet-hooks'
import { useLocation } from 'react-router-dom'
import { usePinnedFileVersion } from './usePinnedFileVersion'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import type { UploadProgress } from '../../../lib/upload-xhr'
import { FileNodeViewer } from './FileNodeViewer'
import { FileVersionUploadDialog } from './FileVersionUploadDialog'
import { useKnowledge } from './KnowledgeProvider'
import { PagePreview } from './PagePreview'
import { useFileSiteAgent } from './useFileSiteAgent'

// The whole IronCalc surface — the widget JS, its 72 kB stylesheet and the
// 1.9 MB wasm — sits behind this one dynamic import. Nothing is fetched while a
// person browses `/knowledge-base`; the chunk arrives the first time a
// spreadsheet page opens, and is cached from then on.
// `LiveSpreadsheetPane` is `SpreadsheetPane` with the live lane wired into its
// seams — the ordering rules, presence and the touch overlay (Phase 3b). It is
// the chunk's entry point rather than a second import, so the boundary this
// comment is about is still exactly one dynamic import.
const WireframePane = lazy(() => import('./wireframe/WireframePane'))
const SpreadsheetPane = lazy(() => import('./spreadsheet/live/LiveSpreadsheetPane'))

type KnowledgeDocumentPaneProps = {
  // The on-demand full-body fetch, handed on so the preview can render the
  // kit's loading / error / retry line for it.
  packageFilesInMenu?: boolean
  bodyQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  breadcrumbPages: KnowledgePageRecord[]
  canWrite: boolean
  /** This pane owns the route's screen header rather than an embedded panel. */
  screen?: boolean
  /** A standalone document window has no parent screen to navigate to. */
  hideNavigation?: boolean
  // The on-demand full body, once it has arrived.
  fullPage?: KnowledgePageRecord
  onBack?: () => void
  page: KnowledgePageRecord
  selectedSpaceId?: string
  spaceName: string
}

// The open document or file node, with everything filed against it: inline
// attachments for readable documents/files and a new version for file nodes.
export const KnowledgeDocumentPane = ({
  bodyQuery,
  packageFilesInMenu = false,
  breadcrumbPages,
  canWrite,
  hideNavigation = false,
  fullPage,
  onBack,
  page,
  screen = false,
  selectedSpaceId,
  spaceName,
}: KnowledgeDocumentPaneProps) => {
  const { t } = useTranslation('knowledgeContent')
  const {
    archivePage,
    archivePending,
    browseTo,
    openEdit,
    openHistory,
    openPagePath,
    publishPage,
    publishPending,
    selectedSpace, sharedItemAccess,
  } = useKnowledge()
  const [versionUploadBase, setVersionUploadBase] =
    useState<NonNullable<KnowledgePageRecord['latestVersion']> | null>(null)
  const [versionProgress, setVersionProgress] = useState<UploadProgress | null>(null)
  const [versionError, setVersionError] = useState<string | null>(null)

  const convertToSpreadsheet = useConvertToSpreadsheet(selectedSpaceId)
  const fileVersionUpload = useUploadFileVersion(page.id, selectedSpaceId)
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  const versionId = page.kind === 'file' ? params.get('versionId') : null
  const pinnedRevision = params.get('draftRevision')
  const reviewedVersion = (fullPage ?? page).latestVersion
  const { pinned, loading } = usePinnedFileVersion(
    page.id, reviewedVersion, versionId, pinnedRevision === null ? undefined : Number(pinnedRevision),
  )
  const filePage = versionId ? { ...page, latestVersion: pinned ?? null } : page
  const root = useRef<HTMLDivElement>(null)
  useFileSiteAgent(root, versionId ? filePage : fullPage ?? page, canWrite && !versionId,
    (file, baseVersionId, baseDraftRevision) =>
      fileVersionUpload.mutateAsync({ file, baseVersionId, baseDraftRevision }))

  if (versionId && !pinned) return loading
    ? <Skeleton variant="detail" />
    : <p role="alert">{t('previewUnavailable')}</p>

  return (
    <div className="relative h-full w-full" ref={root}>
      {page.kind === 'package' ? (
        <Suspense fallback={(
          <div aria-label={t('wireframe.opening')} className="p-4" role="status">
            <Skeleton variant="detail" />
          </div>
        )}>
          <WireframePane filesInMenu={packageFilesInMenu} page={page} canWrite={canWrite}
            screen={screen} hideNavigation={hideNavigation}
            onBack={onBack} />
        </Suspense>
      ) : page.kind === 'spreadsheet' ? (
        <Suspense
          fallback={
            <div
              aria-label={t('openingSpreadsheet', { title: page.title })}
              className="h-full p-4" role="status"
              data-testid="spreadsheet-chunk-loading"
            >
              <Skeleton variant="detail" />
            </div>
          }
        >
          <SpreadsheetPane
            canWrite={canWrite}
            hideNavigation={hideNavigation}
            onBack={onBack}
            page={page}
            screen={screen}
          />
        </Suspense>
      ) : page.kind === 'file' ? (
        <FileNodeViewer
          canWrite={canWrite && !versionId}
          hideNavigation={hideNavigation}
          onBack={onBack}
          onOpenAsSpreadsheet={sharedItemAccess ? undefined : () =>
            convertToSpreadsheet.mutate(page.id, {
              onSuccess: (result) => openPagePath([result.page.id]),
            })}
          onOpenHistory={() => openHistory(page.id)}
          onSaveHtml={(html, baseVersionId, seal, baseDraftRevision) => fileVersionUpload.mutateAsync({
            baseVersionId, baseDraftRevision,
            file: new File([html], page.title, { type: 'text/html' }),
            version: seal,
          })}
          onSaveMarkdown={(markdown, baseVersionId, version, baseDraftRevision) => fileVersionUpload.mutateAsync({
            baseVersionId, baseDraftRevision,
            file: new File([markdown], page.title, { type: 'text/markdown' }),
            version,
          })}
          onUploadVersion={() => setVersionUploadBase((fullPage ?? page).latestVersion ?? null)}
          page={filePage}
          screen={screen}
        />
      ) : (
        <PagePreview
          canManagePage={canWrite && !sharedItemAccess}
          archivePending={archivePending}
          bodyQuery={bodyQuery}
          breadcrumbPages={breadcrumbPages}
          canWrite={canWrite}
          hideNavigation={hideNavigation}
          onBack={onBack}
          onArchive={() => archivePage(page.id)}
          onBrowseRoot={() => browseTo([])}
          onEdit={() => openEdit(page)}
          onOpenHistory={() => openHistory(page.id)}
          onOpenBreadcrumb={(pageId) => {
            const index = breadcrumbPages.findIndex((breadcrumb) => breadcrumb.id === pageId)
            if (index >= 0) openPagePath(breadcrumbPages.slice(0, index + 1).map((item) => item.id))
          }}
          onPublish={() => {
            if (reviewedVersion) publishPage(page.id, reviewedVersion.id, (fullPage ?? page).revision)
          }}
          page={fullPage ?? page}
          screen={screen}
          projectBodySharingAvailable={isProjectPublishedBodySharingHome(fullPage ?? page, selectedSpace)}
          publishPending={publishPending || bodyQuery.isLoading || bodyQuery.isError
            || typeof reviewedVersion?.body !== 'string'}
          spaceName={spaceName}
        />
      )}
      {versionUploadBase && canWrite ? (
        <FileVersionUploadDialog
          error={versionError}
          onClose={() => {
            setVersionUploadBase(null)
            setVersionError(null)
          }}
          onPick={(file) => {
            setVersionError(null)
            setVersionProgress({ loaded: 0, total: file.size, pct: 0 })
            fileVersionUpload.mutate(
              { file, onProgress: setVersionProgress, baseVersionId: versionUploadBase.id,
                baseDraftRevision: versionUploadBase.draftRevision ?? 0 },
              {
                onError: () => setVersionError(t('versionUploadFailed')),
                onSuccess: () => setVersionUploadBase(null),
                onSettled: () => setVersionProgress(null),
              },
            )
          }}
          progressPct={versionProgress?.pct ?? 0}
          title={page.title}
          uploading={fileVersionUpload.isPending}
        />
      ) : null}
    </div>
  )
}
