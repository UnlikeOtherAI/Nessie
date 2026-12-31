import { useTeamSectionAccess } from '../../../../providers/useTeamSectionAccess'
import './finder.css'
import { FinderBulkSelection } from './FinderBulkSelection'
import { useFinderDesigns } from './useFinderDesigns'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Fragment, useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  useKnowledgeRoot,
  useLatestPages,
  useSharedWithMe,
  virtualRows,
} from '../../../../facades/knowledge/finder-hooks'
import { getCookie, setCookie } from '../../../../lib/storage'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useTabParam } from '../../../../navigation/useTabParam'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ColumnBrowserColumn } from '../../../shared/column-browser/ColumnBrowserColumn'
import { ColumnBrowserViewport } from '../../../shared/column-browser/ColumnBrowserViewport'
import { useKnowledge } from '../KnowledgeProvider'
import { isAgentDraft } from '../page-status'
import { FinderAgentsColumn } from './FinderAgentsColumn'
import { FinderListHost } from './FinderListView'
import { FinderRootBrowserColumn } from './FinderRootBrowserColumn'
import { FinderStatusStrip } from './FinderStatusBar'
import type { FinderVirtualRow } from './FinderVirtualColumn'
import { FinderVirtualPane } from './FinderVirtualPane'
import { FinderTreePane } from './FinderTreePane'
import { FinderFolderLanding } from './FinderFolderLanding'
import { FinderScopeReadState, finderKnowledgeReadState } from './FinderScopeReadState'
import type { FinderFolderLevel } from './FinderFolderColumn'
import { buildFinderFolderColumns } from './FinderFolderBrowserColumns'
import { emptyFinderSelection, finderSelectionReducer, visibleSelectedCount } from './finder-selection'
import {
  agentDraftVisibleIds,
  DEFAULT_FINDER_SORT,
  FINDER_SORTS,
  FINDER_SORT_COOKIE,
  isFinderSort,
} from './finder-sort'
import {
  finderBarTitle,
  FINDER_VIEWS,
  type FinderColumnSlot,
  useFinderColumnWidths,
} from './finder-view'
import { buildAgentOpenAction } from './finder-toolbar-actions'
import { useRememberFinderView } from './useFinderViewMemory'
import { finderText } from './finder-text'
import { FinderUploadInput, UploadLeaveGuard, useFinderUploads } from './UploadQueue'
import { useFinderMenus } from './FinderContextMenus'
import { useFinderPageOpening } from './useFinderPageOpening'
import { MoveToDialog } from './MoveToDialog'
import { useFinderMove } from './useFinderMove'
import { useFinderToolbar } from './useFinderToolbar'
import { useFinderTransfers } from './useFinderTransfers'
import { useFinderSpreadsheets } from './useFinderSpreadsheets'
import { useFinderLevels } from './useFinderLevels'
import { useFinderRootNavigation } from './useFinderRootNavigation'
import { finderRouteColumns, isKnowledgeAgentsRoute } from './finder-route-columns'
import type { DocumentsFinderProps } from './documents-finder-types'
import { useNewTableDialog } from '../../tables/dialogs/useNewTableDialog'
import { projectTablesPath, tablesPathsFor } from '../../tables/paths'
import { useTablesEnabled } from '../../tables/useTablesEnabled'

export const DocumentsFinder = ({
  canManageSpace,
  defaultView,
  spaceDisplayName,
  onCreateRootFolder,
  onOpenSettings,
  documentPane,
  scope,
}: DocumentsFinderProps) => {
  const knowledge = useKnowledge()
  const { pathname, search } = useLocation()
  const navigate = useOpenRoute()
  const canOpenAgent = useTeamSectionAccess('admin')
  const single = useNavigationLayout() === 'single'
  const orgScope = scope.kind === 'org'
  const rootQuery = useKnowledgeRoot(orgScope)
  const virtualKind = knowledge.selectedRoot?.kind === 'latest'
    ? 'latest'
    : knowledge.selectedRoot?.kind === 'shared-with-me'
      ? 'shared-with-me'
      : null
  const latestQuery = useLatestPages(
    scope.kind === 'project' ? scope.projectId : undefined,
    virtualKind === 'latest',
  )
  const sharedQuery = useSharedWithMe(virtualKind === 'shared-with-me')
  const virtualQuery = virtualKind === 'latest' ? latestQuery : sharedQuery
  const virtualList = useMemo<FinderVirtualRow[]>(
    () => (virtualKind === 'latest'
      ? virtualRows(latestQuery.data)
      : virtualKind === 'shared-with-me' ? virtualRows(sharedQuery.data) : []),
    [latestQuery.data, sharedQuery.data, virtualKind],
  )
  const rememberView = useRememberFinderView()
  const [view, selectView] = useTabParam('view', FINDER_VIEWS, defaultView)
  const [storedSort] = useState(() => {
    const stored = getCookie(FINDER_SORT_COOKIE)
    return isFinderSort(stored) ? stored : DEFAULT_FINDER_SORT
  })
  const [sort, selectSort] = useTabParam('sort', FINDER_SORTS, storedSort)
  const chooseSort = useCallback((next: typeof sort) => {
    selectSort(next)
    setCookie(FINDER_SORT_COOKIE, next)
  }, [selectSort])
  const { browseTo, pagePath, pageById, selectedSpaceId } = knowledge
  const { scopedReadUnresolved, pagesQuery, spaceQuery } = finderKnowledgeReadState(knowledge, orgScope)

  const [needsReviewOnly, setNeedsReviewOnly] = useState(false)
  useEffect(() => setNeedsReviewOnly(false), [selectedSpaceId])
  const agentDraftCount = useMemo(
    () => knowledge.pages.filter(isAgentDraft).length,
    [knowledge.pages],
  )
  const reviewVisibleIds = useMemo(
    () => (needsReviewOnly
      ? agentDraftVisibleIds(knowledge.pages, isAgentDraft, pageById)
      : null),
    [knowledge.pages, needsReviewOnly, pageById],
  )
  const { levels, pathPages, rowsIn } = useFinderLevels({
    knowledge, reviewVisibleIds, sort, spaceDisplayName, virtualKind,
  })
  const virtualColumnKey = virtualKind ? `virtual:${virtualKind}` : null
  const agentsDirectorySelected = knowledge.selectedRoot?.kind === 'agents'
    || knowledge.selectedRoot?.kind === 'agent-space'
  const agentsDirectoryRendered = agentsDirectorySelected
    || (single && orgScope && isKnowledgeAgentsRoute(pathname))
  const agentsColumnKey = agentsDirectoryRendered ? 'virtual:agents' : null
  const deepestKey = virtualColumnKey ?? levels.at(-1)?.key ?? agentsColumnKey ?? 'root'
  const [selection, dispatch] = useReducer(finderSelectionReducer, emptyFinderSelection(deepestKey))
  const viewScopeKey = virtualColumnKey
    ?? (selectedSpaceId ? `space:${selectedSpaceId}` : agentsDirectorySelected ? 'virtual:agents' : 'root')
  useEffect(() => {
    dispatch({ columnKey: viewScopeKey, type: 'enterColumn' })
  }, [viewScopeKey])
  const activeKey = !single && selection.ids.length > 0 ? selection.columnKey : deepestKey
  const activeLevel = levels.find((level) => level.key === activeKey)
  const activeParentPageId = activeLevel?.parentPageId ?? null
  const rootColumnActive = activeKey === 'root'
  const activeRows = useMemo(
    () => (virtualColumnKey || !activeLevel ? [] : rowsIn(activeLevel.parentPageId)),
    [activeLevel, rowsIn, virtualColumnKey],
  )
  useEffect(() => {
    if (virtualColumnKey) {
      if (virtualQuery.isLoading) return
      dispatch({
        columnKey: virtualColumnKey,
        order: virtualList.map((row) => row.id),
        type: 'reconcile',
      })
      return
    }
    if (!activeLevel) return
    dispatch({
      columnKey: activeLevel.key,
      order: activeRows.map((page) => page.id),
      type: 'reconcile',
    })
  }, [activeLevel, activeRows, virtualColumnKey, virtualList, virtualQuery.isLoading])
  const { agentsDirectoryOpen, backToAgents, backToRoot, openAgentHome, openRootRow,
    selectedRootRowId } = useFinderRootNavigation({ dispatch, knowledge, navigate, orgScope, search })
  const { archiveDialog, openArchive, openDocument, openFileOrDocument, openPageIn,
    openVirtualArchive, unarchiveById } = useFinderPageOpening(
      Boolean(knowledge.selectedSpace?.canWrite), knowledge.openPageDeepLink, dispatch,
      { browseTo, openPagePath: knowledge.openPagePath, pagePath },
    )

  const designs = useFinderDesigns(selectedSpaceId,
    page => knowledge.openPageDeepLink({ pageId: page.id, spaceId: page.spaceId }))
  const spreadsheets = useFinderSpreadsheets({
    openPagePath: knowledge.openPagePath,
    pageById,
    pagePath,
    spaceId: selectedSpaceId,
  })
  const transfers = useFinderTransfers({ pageById, root: rootQuery.data })
  const uploads = useFinderUploads({ pages: knowledge.pages, spaceId: selectedSpaceId,
    onOpenSpreadsheet: (page) => knowledge.openPageDeepLink({ pageId: page.id, spaceId: page.spaceId }) })
  const drag = useFinderMove({
    onForeignDrop: transfers.onForeignDrop,
    pageById,
    selectedIds: selection.ids,
    selectedSpaceId,
  })
  const [bulkOpen, setBulkOpen] = useState(false)
  useEffect(() => setBulkOpen(false), [selectedSpaceId, activeParentPageId])
  const spaceCanWrite = knowledge.selectedSpace?.canWrite ?? false
  // A table lives in Docs › Tables; one made from a project's Docs, or from a
  // folder that is a project's, starts as that project's. Every space carries
  // a project id (personal ones too), so the id alone names no audience.
  const tablesOn = useTablesEnabled()
  const scopeProjectId = scope.kind === 'project' ? scope.projectId : null
  const selected = knowledge.selectedSpace
  const folderProjectId = selected?.metadata?.projectDocuments === true || selected?.visibility === 'project'
    ? selected.projectId ?? null : null
  const newTable = useNewTableDialog({ projectId: scopeProjectId ?? folderProjectId,
    tablePath: tablesPathsFor(scopeProjectId).table })
  const { actions, closeNewFolder, creatingFolderIn, openNewFolderIn } = useFinderToolbar({
    activeKey,
    activeParentPageId,
    agentDraftCount,
    canManageSpace,
    isRootColumn: rootColumnActive,
    isVirtualColumn: Boolean(virtualColumnKey),
    needsReviewOnly,
    onCreateDocument: (parentPageId) => knowledge.openCreate(parentPageId),
    onSelectDocuments: activeLevel && activeRows.length > 0 ? () => setBulkOpen(true) : undefined,
    onCreateRootFolder,
    onCreateWebsite: spaceCanWrite ? designs.openWebsite : undefined,
    onCreateWireframe: spaceCanWrite ? designs.openWireframe : undefined,
    onCreateSpreadsheet: spaceCanWrite ? spreadsheets.openCreate : undefined,
    onCreateTable: tablesOn ? newTable.openCreate : undefined,
    onOpenSettings: () => onOpenSettings(
      activeParentPageId ? pageById(activeParentPageId) : undefined,
    ),
    onSelectSort: chooseSort,
    onSelectView: (next) => {
      selectView(next)
      rememberView(next)
    },
    onToggleNeedsReview: setNeedsReviewOnly,
    onUploadFile: uploads.openPicker,
    showViewAction: !single,
    sort,
    spaceCanWrite,
    spaceReadPending: knowledge.spaceReadPending,
    view,
  })
  const submitFolder = (parentPageId: string | null, name: string) =>
    knowledge.createFolder(parentPageId, name).then(closeNewFolder)

  const agentOpenAction = buildAgentOpenAction({
    onOpenAgent: (agentId) => void navigate(`/admin/agents/${agentId}`),
    ownerAgentId: canOpenAgent ? knowledge.selectedSpace?.ownerAgentId : null,
    scopeAgentId: scope.kind === 'agent' ? scope.agentId : undefined,
  })
  const rootDrop = {
    dropHandlersForSpace: (spaceId: string) => drag.dropHandlersFor(spaceId, {
      kind: 'folder',
      parentPageId: null,
      spaceId,
    }),
    dropTargetId: drag.dropTargetKey,
  }
  const menus = useFinderMenus({
    onBackToRoot: backToRoot,
    onConvertToSpreadsheet: spaceCanWrite ? spreadsheets.convert : undefined,
    onOpenArchive: openArchive, onUnarchive: unarchiveById,
    onOpenRoot: (row) => (row.kind === 'space' && row.role === 'agent' ? openAgentHome(row.space) : openRootRow(row)),
    onCreateRootFolder,
    onCreateWebsite: spaceCanWrite ? designs.openWebsite : undefined,
    onCreateWireframe: spaceCanWrite ? designs.openWireframe : undefined,
    onCreateSpreadsheet: spaceCanWrite ? spreadsheets.openCreate : undefined,
    onCreateTable: tablesOn ? newTable.openCreate : undefined,
    onImportSpreadsheet: spaceCanWrite ? spreadsheets.openImport : undefined,
    onNewFolderIn: (parentPageId) => openNewFolderIn(
      parentPageId ? `folder:${parentPageId}` : `space:${selectedSpaceId}`,
    ),
    onRefresh: column => void (column === 'root' ? rootQuery : virtualQuery).refetch(),
    onUploadFiles: (parentPageId) => {
      if (selectedSpaceId) uploads.openPicker({ parentPageId, spaceId: selectedSpaceId })
    },
    renderMoveTo: (request) => (
      <MoveToDialog
        currentParentPageId={request.currentParentPageId}
        onClose={request.onClose}
        open={request.open}
        pageById={pageById}
        pages={request.pages}
        root={rootQuery.data}
        sourceSpaceId={request.sourceSpaceId}
      />
    ),
    selectedIds: selection.ids,
  })
  const { resizeFor, widthFor } = useFinderColumnWidths()
  const siblingSpaces = scope.kind === 'project'
    ? knowledge.spaces.filter((space) => space.id !== selectedSpaceId)
    : []
  const rootColumn = (
    <FinderRootBrowserColumn
      {...rootDrop}
      backgroundProps={menus.backgroundProps({ kind: 'root' })}
      rowProps={row => menus.rowProps({ kind: 'root', row })}
      actions={single ? actions : undefined}
      activeRowId={selectedRootRowId}
      columnActive={rootColumnActive}
      onOpen={openRootRow}
      query={rootQuery}
      refuseProps={uploads.refuseProps}
      resize={resizeFor('root')}
      title={single && !virtualKind
        ? finderText('knowledgeRoot', 'Docs') : finderText('browse', 'Browse')}
      root={rootQuery.data}
    />
  )
  const agentsColumn = agentsDirectoryRendered ? (
    <ColumnBrowserColumn
      key="virtual:agents"
      onBack={backToRoot}
      resize={resizeFor('virtual')}
      screen
      scrollKey="finder:agents"
      showBack={Boolean(backToRoot)}
      title={finderText('agents', 'Agents')}
    >
      <FinderAgentsColumn
        menus={menus}
        activeAgentId={knowledge.selectedRoot?.kind === 'agent-space' ? knowledge.selectedRoot.agentId : undefined}
        columnActive={activeKey === 'virtual:agents'}
        onOpen={openAgentHome}
        query={rootQuery}
        root={rootQuery.data}
      />
    </ColumnBrowserColumn>
  ) : null
  const agentsDirectoryActive = knowledge.selectedRoot?.kind === 'agents'
  const activeRead = orgScope && (rootColumnActive || agentsDirectoryActive)
    ? rootQuery : virtualColumnKey ? virtualQuery : pagesQuery
  const statusColumnKey = virtualColumnKey ?? activeLevel?.key ?? viewScopeKey
  const statusDisplayedIds = agentsDirectoryActive
    ? []
    : virtualColumnKey
      ? virtualList.map((row) => row.id)
      : activeRows.map((page) => page.id)
  const scopeReadUnavailable = (knowledge.pagesLoadFailed && Boolean(selectedSpaceId) && !knowledge.selectedSpace)
    || scopedReadUnresolved || (!orgScope && knowledge.spacesLoadFailed)
  const statusBar = <FinderStatusStrip
      itemCount={agentsDirectoryActive
        ? rootQuery.data?.agentHomes.length ?? 0
        : virtualColumnKey ? virtualList.length : activeRows.length}
      message={uploads.statusMessage}
      readState={activeRead.isError ? 'error' : activeRead.isLoading ? 'loading' : 'ready'}
      more={Boolean(virtualColumnKey && virtualQuery.hasNextPage)}
      selectedCount={visibleSelectedCount(selection, statusColumnKey, statusDisplayedIds)}
      showStorage={orgScope}
      single={single || scopeReadUnavailable}
      transferRows={transfers.progressRows}
      truncated={agentsDirectoryActive
        ? rootQuery.data?.agentHomesTruncated ?? false
        : rootQuery.data?.sharedTruncated ?? false}
      uploads={uploads}
    />
  const columns = [
    ...(orgScope ? [rootColumn] : []),
    ...(agentsColumn ? [agentsColumn] : []),
    ...(virtualColumnKey
      ? [(
        <FinderVirtualPane
          columnKey={virtualColumnKey}
          dispatch={dispatch}
          key={virtualColumnKey}
          kind={virtualKind ?? 'latest'} menus={menus}
          onBack={backToRoot}
          onOpen={(row) => {
            const inPlace = () =>
              knowledge.openPageDeepLink({ pageId: row.id, spaceId: row.home.spaceId })
            if (row.kind === 'folder') return inPlace()
            if (openVirtualArchive(row)) return
            openDocument({ id: row.id, spaceId: row.home.spaceId, title: row.title }, inPlace)
          }}
          query={virtualQuery}
          refuseProps={uploads.refuseProps}
          resize={resizeFor('virtual')}
          rows={virtualList}
          screen={single && orgScope}
          selection={selection}
        />
      )]
      : buildFinderFolderColumns({ knowledge, levels, rowsIn, single, orgScope, actions,
        agentOpenAction, statusBar, backToAgents, backToRoot, resizeFor, spaceCanWrite, activeKey,
        creatingFolderIn, openNewFolderIn, closeNewFolder, dispatch, drag, openPageIn, pagesQuery,
        submitFolder, menus, uploads, selection, siblingSpaces, spreadsheets, designs,
        onOpenTables: scopeProjectId && tablesOn
          ? () => void navigate(projectTablesPath(scopeProjectId)) : undefined })),
  ]
  const columnSlots: FinderColumnSlot[] = [
    ...(orgScope ? ['root' as const] : []),
    ...(agentsColumn ? ['virtual' as const] : []),
    ...(virtualColumnKey
      ? ['virtual' as const]
      : levels.map((_, index) => `depth:${index}` as const)),
  ]
  const { columns: displayedColumns, slots: displayedColumnSlots } = finderRouteColumns({
    agentsColumn, columns, folderCount: levels.length, orgScope, pathname,
    rootColumn, single, slots: columnSlots, virtualColumnKey,
  })
  const listView = view === 'list' && !single && !virtualColumnKey && !agentsDirectoryOpen && levels.length > 0
  const toolbar = scopeReadUnavailable && orgScope
    ? <ScreenHeader flowOwnsBack onBack={backToAgents ?? backToRoot} title={finderText('documents', 'Documents')} />
    : single ? null : (
      <ScreenHeader actions={actions}
        title={finderBarTitle({
          deepestFolderTitle: pathPages.at(-1)?.title,
          spaceName: spaceDisplayName ?? knowledge.selectedSpace?.name,
          virtualKind,
        })}
      />
    )
  const treeView = !scopeReadUnavailable && view === 'tree' && !single
  const bulkDialog = bulkOpen ? <FinderBulkSelection key={activeKey} rows={activeRows} initialIds={selection.ids}
    canWrite={spaceCanWrite} menus={menus} folderName={activeLevel?.title ?? finderText('documents', 'Documents')}
    onClose={() => setBulkOpen(false)} /> : null
  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
      {treeView ? null : toolbar}
      <div className="flex min-h-0 flex-1">
        {scopeReadUnavailable ? (
          <FinderScopeReadState query={pagesQuery} unavailable={knowledge.spaceUnavailable} />
        ) : treeView ? (
          <FinderTreePane activePageId={knowledge.openPageId} activeRootRowId={selectedRootRowId} browseTo={browseTo}
            createFolderColumnKey={creatingFolderIn} createFolderPending={knowledge.createFolderPending} menus={menus}
            onCancelFolder={closeNewFolder} onSubmitFolder={submitFolder}
            onOpenDocument={(page, path) => openFileOrDocument(page, () => knowledge.openPagePath(path))}
            onOpenRoot={openRootRow} onCreateSpace={onCreateRootFolder} pagePath={pagePath} pagesQuery={pagesQuery}
            root={rootQuery.data} rootQuery={rootQuery} rowsIn={rowsIn} selectedSpaceId={selectedSpaceId}
            scopedSpaceId={scope.kind === 'agent' ? selectedSpaceId : undefined}
            documentPane={documentPane} footer={statusBar} header={toolbar}
            folderContent={selectedSpaceId && activeLevel ? <FinderFolderLanding canWrite={spaceCanWrite}
              pendingQuery={knowledge.spaceReadPending ? spaceQuery : undefined}
              empty={(activeParentPageId ? knowledge.childrenOf(activeParentPageId) : knowledge.rootPages).length === 0}
              folderName={activeLevel.title} target={{ parentPageId: activeParentPageId, spaceId: selectedSpaceId }}
              onCreateFolder={spaceCanWrite ? () => openNewFolderIn(activeLevel.key) : undefined}
              onCreateDocument={spaceCanWrite ? () => knowledge.openCreate(activeParentPageId) : undefined}
              onCreateWebsite={spaceCanWrite ? () => designs.openWebsite(activeParentPageId) : undefined}
              onCreateWireframe={spaceCanWrite ? () => designs.openWireframe(activeParentPageId) : undefined}
              onCreateSpreadsheet={spaceCanWrite ? () => spreadsheets.openCreate(activeParentPageId) : undefined}
              uploads={uploads} /> : undefined}
            onOpenAgent={openAgentHome} projectId={scope.kind === 'project' ? scope.projectId : undefined}
            virtualListing={virtualKind ? { dispatch, kind: virtualKind, menus, openDocument,
              openPageDeepLink: knowledge.openPageDeepLink, query: virtualQuery,
              rows: virtualList, selection } : undefined} />
        ) : listView ? (
          <>
            {orgScope ? (
              <div className="h-full flex-shrink-0" style={{ width: widthFor('root') }}>
                {rootColumn}
              </div>
            ) : null}
            <FinderListHost
              showSpaceReviews={!knowledge.sharedItemAccess}
              rowProps={menus.rowProps}
              backgroundProps={menus.backgroundProps({ kind: 'folder',
                parentPageId: levels.at(-1)?.parentPageId ?? null })}
              creatingFolder={creatingFolderIn === levels.at(-1)?.key}
              createFolderPending={knowledge.createFolderPending}
              dispatch={dispatch} level={levels.at(-1) as FinderFolderLevel}
              onBrowseTo={(pageId) => {
                if (pageId === null) return browseTo([])
                const at = pagePath.indexOf(pageId)
                browseTo(at >= 0 ? pagePath.slice(0, at + 1) : [pageId])
              }}
              onCreateFolder={() => openNewFolderIn(levels.at(-1)?.key ?? null)} onCancelFolder={closeNewFolder}
              onOpen={(page) => openPageIn(levels.at(-1) as FinderFolderLevel, page)} onSelectSort={chooseSort}
              onSubmitFolder={(name) => submitFolder(levels.at(-1)?.parentPageId ?? null, name)} pageById={pageById}
              pathPages={pathPages}
              rootLabel={spaceDisplayName ?? knowledge.selectedSpace?.name
                ?? finderText('documents', 'Documents')}
              rows={rowsIn(levels.at(-1)?.parentPageId ?? null)}
              selection={selection}
              sort={sort}
            />
          </>
        ) : (
          <div className="min-w-0 flex-1">
            <ColumnBrowserViewport
              activeColumn={displayedColumns.length - 1}
              columns={displayedColumns.map((column, index) => index === displayedColumns.length - 1
                ? <Fragment key="finder-overlays">{column}{archiveDialog}{menus.dialogs}{bulkDialog}
                    {spreadsheets.dialogs}{uploads.importDialogs}</Fragment> : column)}
              columnWidths={displayedColumnSlots.map(widthFor)}
              stageScope="knowledge"
            />
          </div>
        )}
      </div>
      {treeView || single ? null : statusBar}
      {documentPane && view !== 'tree' ? (
        <div className="absolute inset-0 z-[var(--layer-stack)] bg-[color:var(--main)]">{documentPane}</div>
      ) : null}
      <FinderUploadInput
        parentPageId={activeParentPageId}
        spaceId={selectedSpaceId}
        uploads={uploads}
      />
      <UploadLeaveGuard queue={uploads.queue} />
      {treeView || listView ? <>{spreadsheets.dialogs}{uploads.importDialogs}</> : null}
      {treeView || listView ? <>{menus.dialogs}{bulkDialog}</> : null}
      {treeView || listView ? archiveDialog : null}
      {transfers.prompt}
      {newTable.dialog}{designs.dialog}
    </div>
  )
}
