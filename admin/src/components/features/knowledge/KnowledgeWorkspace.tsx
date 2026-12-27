import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { ownsKnowledgeDocumentStage } from '../../../navigation/knowledge-document-path'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { LOCAL_BACK_PRIORITY } from '../../../navigation/LocalBackContext'
import { NestedStage, useNestedStageHosted } from '../../../navigation/NestedStage'
import { useTabParam } from '../../../navigation/useTabParam'
import { Skeleton } from '../../primitives/Skeleton'
import { KnowledgeDocumentPane } from './KnowledgeDocumentPane'
import { knowledgePageAncestors } from './page-ancestors'
import { useKnowledge } from './KnowledgeProvider'
import { DocumentsFinder } from './finder/DocumentsFinder'
import { FINDER_VIEWS } from './finder/finder-view'
import { useFinderDefaultView } from './finder/useFinderViewMemory'
import type { FinderScope } from './finder/documents-finder-types'

const CreateSpaceDialog = lazyDoorway(() => import('./CreateSpaceDialog').then((m) => m.CreateSpaceDialog))
const KnowledgeEditorPane = lazyDoorway(() => import('./KnowledgeEditorPane').then((m) => m.KnowledgeEditorPane))
const KnowledgeHistoryDialog = lazyDoorway(() =>
  import('./KnowledgeHistoryDialog').then((m) => m.KnowledgeHistoryDialog))
const ProductDocumentsView = lazyDoorway(() => import('./ProductDocumentsView').then((m) => m.ProductDocumentsView))
const SpaceSettingsDialog = lazyDoorway(() => import('./SpaceSettingsDialog').then((m) => m.SpaceSettingsForTarget))
const FolderSettingsDialog = lazyDoorway(() => import('./FolderSettingsDialog').then((m) => m.FolderSettingsDialog))

const editorFallback = <Skeleton className="p-6" variant="detail" />

/**
 * The Knowledge work surface: the Finder, the open document beside it, and the
 * full-width editor a document opens into. Version history opens in a modal
 * over the document, using the same shell as Upload a new version.
 *
 * The document and editor are nested stages (docs/navigation/overview.md §6).
 * Where a single-column stack hosts them each is a real layer: it slides in, Back
 * unwinds exactly one level and the edge swipe drives the top one. Where no
 * stack hosts stages (a split layout, an isolated render) they render inline.
 * The Finder places documents beside the hierarchy in Tree and over its whole
 * browser in Columns/List; the editor remains a full-width stage.
 * Keeping the Finder mounted preserves its folder, scroll and selection.
 *
 * `knowledge:folder` is **gone**: the Finder sits on `ColumnBrowserViewport`,
 * whose columns are already `column:<k>` stages on `single`, so a folder is a
 * layer without this file knowing anything about it.
 */
type KnowledgeWorkspaceProps = {
  canManageSpace?: boolean
  /** Which browser this is: the section, a project's tab, an agent's. */
  scope?: FinderScope
}

export const KnowledgeWorkspace = ({
  canManageSpace,
  scope = { kind: 'org' },
}: KnowledgeWorkspaceProps = {}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: tFinder } = useTranslation('knowledgeFinder')
  const { pathname } = useLocation()
  // Where the Finder opens is decided once, here, and handed to the Finder and
  // to the document beside it. Both read the view from the address with this
  // fallback, so they cannot disagree about it while the navigation style is
  // being written (the address is not).
  const defaultView = useFinderDefaultView()
  const [view] = useTabParam('view', FINDER_VIEWS, defaultView)
  const {
    activeProductView,
    selectedSpace, sharedItemAccess,
    selectedSpaceId,
    pagePath,
    openPageId,
    pageById,
    createSpace,
    createSpacePending,
    editor,
    closeEditor,
    popTo,
    historyPageId,
    spaceSettings,
    openSpaceSettings,
    closeSpaceSettings,
    updateSpace,
    browseTo,
  } = useKnowledge()
  // The stack's presence — never a breakpoint — decides whether the stages are
  // layers over this route or panes composed in place.
  const stacked = useNestedStageHosted()

  const pathPages = pagePath
    .map((pageId) => pageById(pageId))
    .filter((page): page is NonNullable<typeof page> => Boolean(page))
  const current = openPageId ? pageById(openPageId) : undefined
  const breadcrumbPages = knowledgePageAncestors(current, pageById)
  const depth = current ? pathPages.findIndex((page) => page.id === current.id) : -1
  const parentPage = depth > 0 ? pathPages[depth - 1] : undefined

  // A folder is a browser location, not a document detail. Closing a document
  // from one must remove only the open page and leave its folder column in
  // place; a real parent document still uses the shared parent-detail Back.
  const closeDocument = parentPage?.kind === 'folder'
    ? () => browseTo(pagePath.slice(0, -1))
    : () => popTo(depth)
  const documentBackLabel = parentPage?.kind === 'folder'
    ? t('backToFolder')
    : depth > 0 ? t('backToParentPage') : t('backToSpace')

  const canWrite = selectedSpace?.canWrite ?? false
  const canEditItem = canWrite || sharedItemAccess === 'edit'
  const canManageAccess = selectedSpace?.canManageAccess ?? false
  const projectRootSelected = selectedSpace?.metadata?.projectDocuments === true
  const projectsQuery = useProjects(projectRootSelected)
  const projectRootName = projectRootSelected
    ? projectsQuery.data?.find((project) => project.id === selectedSpace?.projectId)?.name ?? t('project')
    : undefined
  const spaceDisplayName = sharedItemAccess ? tFinder('sharedWithMe') : projectRootName ?? selectedSpace?.name ?? t('documents')
  // A space administrator must retain the settings doorway after enabling
  // writeRestricted, even when that switch removes ordinary content writes.
  const canManage = (canWrite && (canManageSpace ?? true)) || canManageAccess

  // Which stages are open. A stack shows them all at once, one layer each. On
  // wider layouts the Finder owns document placement: Tree keeps it in the
  // reading pane beside the hierarchy, while Columns and List cover their
  // browser with the same document surface.
  const editorOpen = Boolean(editor) && canEditItem
  // A seeded Knowledge directory shares selection with the live space, but
  // must not claim its document before that space's folder stages mount.
  const documentOpen = ownsKnowledgeDocumentStage(pathname) && Boolean(current) && (stacked || !editorOpen)
  const browserVisible = stacked || !editorOpen
  // On split layouts the Finder renders the document inline, so its nested
  // stage is inactive. The dialog must render at the workspace level there.
  const historyInDocumentStage = stacked && documentOpen

  // The space-pages list omits page bodies (they're large and the browser never
  // shows them). Fetch the full body on demand for whichever page actually
  // needs it — the editor is gated on this so it never opens, and therefore can
  // never save, with an empty body.
  const fullBodyPageId =
    editor?.mode === 'edit'
      ? editor.page.id
      : historyPageId ?? (current && current.kind !== 'file' ? current.id : undefined)
  const fullPageQuery = useKnowledgePage(fullBodyPageId)
  const fullPage =
    fullPageQuery.data && fullPageQuery.data.id === fullBodyPageId ? fullPageQuery.data : undefined

  // Uploading is the Finder's own (uploads-and-indexing.md §2): one queue, one
  // file picker and one set of placeholder rows, all inside `DocumentsFinder`.
  // The single-file doorway that stood here until Wave 2 landed is gone —
  // two file inputs on one screen is two answers to one question.
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false)
  const [settingsFolder, setSettingsFolder] = useState<NonNullable<typeof current> | null>(null)

  // The open document or file node, with its attachments and versions.
  const documentPane = current ? (
    <KnowledgeDocumentPane
      packageFilesInMenu={view === 'tree' && !stacked}
      bodyQuery={fullPageQuery}
      breadcrumbPages={breadcrumbPages}
      canWrite={canEditItem}
      fullPage={fullPage}
      // Tree keeps the hierarchy beside the document, so a Back button in the
      // document's header would duplicate the navigation already on screen.
      onBack={stacked || (view === 'tree' && !sharedItemAccess) ? undefined : closeDocument}
      page={current}
      selectedSpaceId={selectedSpaceId}
      spaceName={spaceDisplayName}
    />
  ) : null

  const browser = (
    <div className="relative h-full w-full">
      <DocumentsFinder
        canManageSpace={canManage}
        defaultView={defaultView}
        documentPane={!stacked && documentOpen ? documentPane : undefined}
        onCreateRootFolder={scope.kind === 'org' ? () => setCreateSpaceOpen(true) : undefined}
        onOpenSettings={(folder) => {
          if (folder?.kind === 'folder') setSettingsFolder(folder)
          else if (selectedSpace) openSpaceSettings({ spaceId: selectedSpace.id })
        }}
        scope={scope}
        spaceDisplayName={spaceDisplayName}
      />
      {spaceSettings && (scope.kind === 'org' || spaceSettings.spaceId === selectedSpace?.id) ? (
        <Suspense fallback={null}>
          <SpaceSettingsDialog
            key={spaceSettings.spaceId}
            canManageSpace={canManageSpace}
            onClose={closeSpaceSettings}
            onSave={updateSpace}
            projectRootName={projectRootName}
            selectedSpace={selectedSpace}
            target={spaceSettings}
          />
        </Suspense>
      ) : null}
      {settingsFolder && selectedSpaceId ? (
        <Suspense fallback={null}>
          <FolderSettingsDialog
            folder={pageById(settingsFolder.id) ?? settingsFolder}
            onClose={() => setSettingsFolder(null)}
            open
            spaceId={selectedSpaceId}
          />
        </Suspense>
      ) : null}
      {/* A new space needs a visibility choice, which an inline folder-name
          field cannot carry — so the Knowledge root uses this dialog. */}
      {createSpaceOpen ? (
        <Suspense fallback={null}>
          <CreateSpaceDialog
            onClose={() => setCreateSpaceOpen(false)}
            onCreate={async (name, memberAgentIds, visibility) => {
              await createSpace(name, memberAgentIds, visibility)
            }}
            open
            pending={createSpacePending}
          />
        </Suspense>
      ) : null}
    </div>
  )

  const editorPane = editorOpen ? (
    <Suspense fallback={editorFallback}>
      <KnowledgeEditorPane
        onBack={stacked ? undefined : closeEditor}
        spaceName={spaceDisplayName}
      />
    </Suspense>
  ) : null
  const historyDialog = historyPageId ? (
    <Suspense fallback={null}><KnowledgeHistoryDialog /></Suspense>
  ) : null

  return (
    <>
      {activeProductView ? (
        // A product Documents view (e.g. DeepWater Research) owns the whole
        // main area instead of a folder's pages.
        <Suspense fallback={editorFallback}>
          <ProductDocumentsView view={activeProductView} />
        </Suspense>
      ) : browserVisible ? (
        <div className="relative h-full min-h-0 w-full">{browser}</div>
      ) : null}
      <NestedStage
        active={historyInDocumentStage}
        id="knowledge:document"
        label={documentBackLabel}
        onBack={closeDocument}
        priority={LOCAL_BACK_PRIORITY.knowledgeDocument}
      >
        {documentPane}
        {/* A dialog opened over a phone document belongs to that stage's
            overlay layer, so it stays visible while the route below is inert. */}
        {historyInDocumentStage ? historyDialog : null}
      </NestedStage>
      <NestedStage
        active={editorOpen}
        id="knowledge:editor"
        label={t('backFromPageEditor')}
        onBack={closeEditor}
        priority={LOCAL_BACK_PRIORITY.knowledgeEditor}
        // The editor holds its draft in its own state and publishes no dirty
        // signal, so the swipe stays refused for as long as it is open: a
        // half-written page must never be lost to a stray edge gesture.
        swipeable={false}
      >
        {editorPane}
      </NestedStage>
      {!historyInDocumentStage ? historyDialog : null}
    </>
  )
}
