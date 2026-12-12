import { Skeleton } from '../components/primitives/Skeleton'
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useParams } from 'react-router-dom'
import { KnowledgeDocumentPane } from '../components/features/knowledge/KnowledgeDocumentPane'
import { KnowledgeEditorPane } from '../components/features/knowledge/KnowledgeEditorPane'
import { KnowledgeHistoryDialog } from '../components/features/knowledge/KnowledgeHistoryDialog'
import { NestedStage } from '../navigation/NestedStage'
import { LOCAL_BACK_PRIORITY } from '../navigation/LocalBackContext'
import { KnowledgeProvider, useKnowledge } from '../components/features/knowledge/KnowledgeProvider'
import { knowledgePageAncestors } from '../components/features/knowledge/page-ancestors'
import { QueryState } from '../components/shared/QueryState'
import { useKnowledgePage } from '../facades/knowledge/hooks'
import { isDesktopApp } from '../lib/desktop'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { ToastProvider } from '../providers/ToastProvider'
import { SiteAgentHostProvider } from '../providers/SiteAgentHostProvider'
import { SiteAgentGlobalRail } from '../components/shared/SiteAgentGlobalRail'

/**
 * One document, in a window of its own.
 *
 * The desktop shell makes that window (`desktop_open_document_window`) and
 * points it at this route on the origin the main window is already signed in
 * to, which is the whole reason it arrives authenticated. Nothing here is
 * shell-only: it is an ordinary admin route, so the same URL opens in a
 * browser tab, which is where it is verified.
 *
 * There is no navigation sidebar or tab bar — a window holding one document
 * has nowhere else to go. It keeps the shared Help doorway and the *same*
 * pane the work surface uses, so the document's attachments, versions,
 * comments and editor doorways are the ones the reader already knows, rather
 * than a second rendering of a document that would drift from the first.
 */

const DocumentWindowView = ({ pageId }: { pageId: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: tFinder } = useTranslation('knowledgeFinder')
  const {
    closeEditor,
    editor,
    openPageId,
    openPagePath,
    pageById,
    pagesLoadFailed,
    pagesLoading,
    refetchPages,
    selectedSpace,
    sharedItemAccess,
    selectedSpaceId,
  } = useKnowledge()

  // The window opens on exactly one document. Every navigation function the
  // provider returns keeps its identity for the life of the mount, so this
  // runs on arrival and on a genuinely different page id — never on a
  // re-render.
  useEffect(() => {
    openPagePath([pageId])
  }, [openPagePath, pageId])

  const spaceName = selectedSpace?.name ?? (sharedItemAccess ? tFinder('sharedWithMe') : t('documents'))
  const current = openPageId ? pageById(openPageId) : undefined

  // The space-pages list omits page bodies; the body is fetched for the one
  // page this window exists to show. A file node has no body to fetch.
  const fullBodyPageId = current && current.kind !== 'file' ? current.id : undefined
  const fullPageQuery = useKnowledgePage(fullBodyPageId)
  const fullPage =
    fullPageQuery.data && fullPageQuery.data.id === fullBodyPageId ? fullPageQuery.data : undefined

  // The window's own name, in the taskbar, the Window menu and the switcher.
  // The shell titles the window when it builds it; this keeps that title true
  // after a rename, and is what titles it at all on a build whose shell
  // predates the command.
  useEffect(() => {
    if (!current) return
    document.title = `${current.title} — Nessie`
  }, [current])

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[color:var(--main)] text-[color:var(--tx)]">
      {/* The window's own title bar. Every desktop platform paints its window
          controls *over* the webview — macOS floats its traffic lights there,
          Windows and Linux have the admin draw the controls itself — and the
          shell normally reserves that lane inside its top bar. A document
          window has no top bar, so without this strip the document's own
          header paints underneath the controls; on Windows and Linux it is
          also underneath the frame's drag region, which makes it unclickable
          rather than merely obscured. */}
      {isDesktopApp() ? (
        <div aria-hidden="true" className="document-window-titlebar" data-tauri-drag-region />
      ) : null}
      <div className="min-h-0 flex-1">
      {editor && (selectedSpace?.canWrite || sharedItemAccess === 'edit') ? (
        <NestedStage
          active
          id="knowledge:editor"
          label={t('backFromPageEditor')}
          onBack={closeEditor}
          priority={LOCAL_BACK_PRIORITY.knowledgeEditor}
          swipeable={false}
        >
          <KnowledgeEditorPane hideNavigation onBack={closeEditor} screen spaceName={spaceName} />
        </NestedStage>
      ) : (
      <QueryState loadingVariant="detail"
        className="py-16"
        // A document that has been deleted, archived out of view, or was
        // never in this space is a different fact from a fetch that failed,
        // and from one still in flight. The space is resolved by an effect on
        // the provider's first commit, so "no space yet" is still loading —
        // without that, the empty line flashes for one frame on every open.
        emptyLabel={t('documentMissing')}
        errorLabel={t('documentLoadError')}
        isEmpty={!current}
        loadingLabel={t('loading')}
        query={{
          isError: pagesLoadFailed,
          isLoading: pagesLoading || !selectedSpaceId,
          refetch: refetchPages,
        }}
      >
        {() =>
          current ? (
            <KnowledgeDocumentPane
              bodyQuery={fullPageQuery}
              breadcrumbPages={knowledgePageAncestors(current, pageById)}
              canWrite={Boolean(selectedSpace?.canWrite) || sharedItemAccess === 'edit'}
              fullPage={fullPage}
              hideNavigation
              page={current}
              selectedSpaceId={selectedSpaceId}
              screen
              spaceName={spaceName}
            />
          ) : null
        }
      </QueryState>
      )}
      <KnowledgeHistoryDialog />
      </div>
    </div>
  )
}

export const DocumentWindowPage = () => {
  const context = useTeamContentContext()
  const { t } = useTranslation('knowledgeContent')
  const { pageId, spaceId } = useParams<{ pageId: string; spaceId: string }>()
  const { me, sessionState } = useAuthSession()

  if (sessionState === 'bootstrap') return <Navigate replace to="/bootstrap" />

  if (sessionState === 'loading' || (sessionState === 'authenticated' && !context.key)) {
    return (
      <main className="h-screen bg-[color:var(--main)] p-6">
        <Skeleton label={t('loading')} variant="detail" />
      </main>
    )
  }

  if (sessionState !== 'authenticated' || !me) return <Navigate replace to="/login" />

  // A window is only ever built with both ids; a hand-typed address that is
  // missing one belongs on the browser, not on an empty pane.
  if (!pageId || !spaceId) return <Navigate replace to="/knowledge-base" />

  return (
    <TeamQueryProvider key={context.generation}>
    <ToastProvider>
      <SiteAgentHostProvider>
        <SiteAgentGlobalRail>
          <KnowledgeProvider key={context.generation} spaceId={spaceId}>
            <DocumentWindowView pageId={pageId} />
          </KnowledgeProvider>
        </SiteAgentGlobalRail>
      </SiteAgentHostProvider>
    </ToastProvider>
    </TeamQueryProvider>
  )
}
