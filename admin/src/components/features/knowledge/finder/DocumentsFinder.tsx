import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Fragment, useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import {
  useKnowledgeRoot,
  useLatestPages,
  useSharedWithMe,
  virtualRows,
} from '../../../../facades/knowledge/finder-hooks'
import { getCookie, setCookie } from '../../../../lib/storage'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useTabParam } from '../../../../navigation/useTabParam'
import { ColumnBrowserColumn } from '../../../shared/column-browser/ColumnBrowserColumn'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ColumnBrowserViewport } from '../../../shared/column-browser/ColumnBrowserViewport'
import { useKnowledge } from '../KnowledgeProvider'
import { isAgentDraft } from '../page-status'
import { FinderListHost } from './FinderListView'
import { FinderRootBrowserColumn } from './FinderRootBrowserColumn'
import { FinderAgentsBrowserColumn } from './FinderAgentsBrowserColumn'
import { FinderStatusStrip } from './FinderStatusBar'
import type { FinderVirtualRow } from './FinderVirtualColumn'
import { FinderVirtualPane } from './FinderVirtualPane'
import { FinderTreePane } from './FinderTreePane'
import { FinderScopeReadState } from './FinderScopeReadState'
import { FinderFolderHost, type FinderFolderLevel } from './FinderFolderColumn'
import { emptyFinderSelection, finderSelectionReducer } from './finder-selection'
import {
  agentDraftVisibleIds,
  DEFAULT_FINDER_SORT,
  FINDER_SORTS,
  FINDER_SORT_COOKIE,
  isFinderSort,
  sortFinderRows,
} from './finder-sort'
import {
  finderBarTitle,
  FINDER_VIEWS,
  type FinderColumnSlot,
  useFinderColumnWidths,
} from './finder-view'
import { buildAgentOpenAction } from './finder-toolbar-actions'
import { useRememberFinderView } from './useFinderViewMemory'
import { agentDocumentsSpaceDisplayName } from './agent-space-name'
import { finderText } from './finder-text'
import { FinderUploadInput, UploadLeaveGuard, useFinderUploads } from './UploadQueue'
import { useFinderMenus } from './FinderContextMenus'
import { useFinderArchive } from './useFinderArchive'
import { MoveToDialog } from './MoveToDialog'
import { useFinderMove } from './useFinderMove'
import { useFinderToolbar } from './useFinderToolbar'
import { useFinderTransfers } from './useFinderTransfers'
import { useFinderSpreadsheets } from './useFinderSpreadsheets'
import { useFinderRootNavigation } from './useFinderRootNavigation'
import { finderRouteColumns, isKnowledgeAgentsRoute } from './finder-route-columns'
import type { DocumentsFinderProps } from './documents-finder-types'

/** Shared document viewport; only its root scope changes between doorways. */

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
  const selectedSpace = knowledge.selectedSpace
  const { pathname, search } = useLocation()
  const navigate = useOpenRoute()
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

  // ── View, sort and the open folder, all in the URL ────────────────────────
  // The fallback is the workspace's, fixed for as long as it is mounted, so it
  // cannot move under the hook that deletes a `?view=` equal to it.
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

  const { browseTo, childrenOf, pagePath, pageById, rootPages, selectedSpaceId } = knowledge
  const scopedReadUnresolved = !orgScope && !knowledge.selectedSpace && !knowledge.spacesLoaded
  // A failed read must reach the column, or an empty folder and a dead server
  // look identical on screen. In project and agent scope the spaces read is
  // what resolves the folder at all, so its failure counts here too — and
  // Retry has to re-run whichever one actually failed.
  const pagesQuery = {
    isError: knowledge.pagesLoadFailed || knowledge.spacesLoadFailed,
    isLoading: knowledge.pagesLoading || (scopedReadUnresolved && !knowledge.spacesLoadFailed),
    refetch: () => {
      if (knowledge.spacesLoadFailed) knowledge.refetchSpaces()
      if (knowledge.pagesLoadFailed) knowledge.refetchPages()
    },
  }

  // ── Needs review ──────────────────────────────────────────────────────────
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

  // ── The columns, as data ──────────────────────────────────────────────────
  // The browse path, as pages — minus the open page on the end of it. A
  // document is *in* a folder, never a folder itself, so a path ending in one
  // must not grow a column: the Finder drew an empty column named after the
  // open document, said "Nothing here yet" inside it, and on `single` that
  // column was the whole screen.
  const pathPages = useMemo(
    () => {
      const pages = pagePath
        .map((id) => pageById(id))
        .filter((page): page is KnowledgePageRecord => Boolean(page))
      return pages.at(-1) && pages.at(-1)?.kind !== 'folder' ? pages.slice(0, -1) : pages
    },
    [pageById, pagePath],
  )
  const rowsIn = useCallback(
    (parentPageId: string | null): KnowledgePageRecord[] => {
      const all = parentPageId === null ? rootPages : childrenOf(parentPageId)
      const filtered = reviewVisibleIds ? all.filter((page) => reviewVisibleIds.has(page.id)) : all
      return sortFinderRows(filtered, sort)
    },
    [childrenOf, reviewVisibleIds, rootPages, sort],
  )

  const levels: FinderFolderLevel[] = useMemo(() => {
    if (!selectedSpaceId || virtualKind) return []
    // An agent's Documents home is named `${agent} — Documents`; in the
    // column's own header the suffix is furniture (agent-space-name.ts).
    const spaceName = spaceDisplayName ?? selectedSpace?.name ?? finderText('documents', 'Documents')
    return [
      {
        depth: 0,
        key: `space:${selectedSpaceId}`,
        parentPageId: null,
        title: selectedSpace?.ownerAgentId
          ? agentDocumentsSpaceDisplayName(spaceName)
          : spaceName,
      },
      ...pathPages.map((folder, index) => ({
        depth: index + 1,
        key: `folder:${folder.id}`,
        parentPageId: folder.id,
        title: folder.title,
      })),
    ]
  }, [selectedSpace?.name, selectedSpace?.ownerAgentId, pathPages, selectedSpaceId, spaceDisplayName, virtualKind])

  const virtualColumnKey = virtualKind ? `virtual:${virtualKind}` : null
  const agentsDirectorySelected = knowledge.selectedRoot?.kind === 'agents'
    || knowledge.selectedRoot?.kind === 'agent-space'
  // On a phone every addressable Knowledge root destination is already a
  // route layer. Keep its column mounted from the route even during the short
  // fetch/state sync on a cold deep link; otherwise the route and a nested
  // column stage both push and the old Documents screen remains on top.
  const agentsDirectoryRendered = agentsDirectorySelected
    || (single && orgScope && isKnowledgeAgentsRoute(pathname))
  const agentsColumnKey = agentsDirectoryRendered ? 'virtual:agents' : null
  const deepestKey = virtualColumnKey ?? levels.at(-1)?.key ?? agentsColumnKey ?? 'root'
  const [selection, dispatch] = useReducer(finderSelectionReducer, emptyFinderSelection(deepestKey))

  // The column holding the selection, else the deepest open one — where a new
  // folder or file lands.
  const activeKey = selection.ids.length > 0 ? selection.columnKey : deepestKey
  const activeLevel = levels.find((level) => level.key === activeKey)
  const activeParentPageId = activeLevel?.parentPageId ?? null
  const rootColumnActive = activeKey === 'root'
  const activeRows = useMemo(
    () => (virtualColumnKey || !activeLevel ? [] : rowsIn(activeLevel.parentPageId)),
    [activeLevel, rowsIn, virtualColumnKey],
  )

  // A selection that outlives its row is a toolbar acting on nothing.
  useEffect(() => {
    if (virtualColumnKey || !activeLevel) return
    dispatch({
      columnKey: activeLevel.key,
      order: activeRows.map((page) => page.id),
      type: 'reconcile',
    })
  }, [activeLevel, activeRows, virtualColumnKey])

  // ── Opening ───────────────────────────────────────────────────────────────
  const { agentsDirectoryOpen, backToAgents, backToRoot, openAgentHome, openRootRow,
    selectedRootRowId } = useFinderRootNavigation({ dispatch, knowledge, navigate, orgScope, search })

  // Where an opened document goes: the pane beside the browser, or — on the
  // desktop shell — a window of its own. A folder never reaches it.
  const onExtracted = useCallback((target: { pageId: string; spaceId: string }) => {
    dispatch({ columnKey: `folder:${target.pageId}`, type: 'enterColumn' })
    knowledge.openPageDeepLink(target)
  }, [knowledge])
  const { archiveDialog, openArchive, openDocument, openFileOrDocument, openVirtualArchive, unarchiveById } =
    useFinderArchive(Boolean(knowledge.selectedSpace?.canWrite), onExtracted)

  const openPageIn = useCallback(
    (level: FinderFolderLevel, page: KnowledgePageRecord) => {
      const prefix = pagePath.slice(0, level.depth)
      if (page.kind === 'folder') {
        browseTo([...prefix, page.id])
        dispatch({ columnKey: `folder:${page.id}`, type: 'enterColumn' })
        return
      }
      openFileOrDocument(page, () => knowledge.openPagePath([...prefix, page.id]))
    },
    [browseTo, knowledge, openFileOrDocument, pagePath],
  )

  // ── Spreadsheets ──────────────────────────────────────────────────────────
  // "New spreadsheet", "Import spreadsheet…" and "Open as spreadsheet" — the
  // three doorways onto the spreadsheet page kind, and the two dialogs they
  // open. Every one of them lands the new page *in the folder the person is
  // standing in* and then opens it, because a workbook nobody was taken to is
  // a row in a list somewhere.
  const spreadsheets = useFinderSpreadsheets({
    openPagePath: knowledge.openPagePath,
    pageById,
    pagePath,
    spaceId: selectedSpaceId,
  })

  const transfers = useFinderTransfers({ pageById, root: rootQuery.data })
  const uploads = useFinderUploads({ pages: knowledge.pages, spaceId: selectedSpaceId })
  const drag = useFinderMove({
    onForeignDrop: transfers.onForeignDrop,
    pageById,
    selectedIds: selection.ids,
    selectedSpaceId,
  })

  // ── The toolbar ───────────────────────────────────────────────────────────
  const spaceCanWrite = knowledge.selectedSpace?.canWrite ?? false
  const { actions, closeNewFolder, creatingFolderIn, openNewFolderIn } = useFinderToolbar({
    activeKey,
    activeParentPageId,
    agentDraftCount,
    canManageSpace,
    isRootColumn: rootColumnActive,
    isVirtualColumn: Boolean(virtualColumnKey),
    needsReviewOnly,
    onCreateDocument: (parentPageId) => knowledge.openCreate(parentPageId),
    onCreateRootFolder,
    onCreateSpreadsheet: spaceCanWrite ? spreadsheets.openCreate : undefined,
    onImportSpreadsheet: spaceCanWrite ? spreadsheets.openImport : undefined,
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
    view,
  })
  const submitFolder = (parentPageId: string | null, name: string) =>
    void knowledge.createFolder(parentPageId, name).finally(closeNewFolder)

  // The agent doorway is the documents column's own header button now, not a
  // toolbar action: "Open" belongs on the column that *is* the agent's
  // documents folder (finder-toolbar-actions.ts).
  const agentOpenAction = buildAgentOpenAction({
    onOpenAgent: (agentId) => void navigate(`/admin/agents/${agentId}`),
    ownerAgentId: knowledge.selectedSpace?.ownerAgentId,
    scopeAgentId: scope.kind === 'agent' ? scope.agentId : undefined,
  })

  // A root row is the only place a different root folder can receive a drop.
  const rootDrop = {
    dropHandlersForSpace: (spaceId: string) => drag.dropHandlersFor(spaceId, {
      kind: 'folder',
      parentPageId: null,
      spaceId,
    }),
    dropTargetId: drag.dropTargetKey,
  }

  const menus = useFinderMenus({
    onConvertToSpreadsheet: spaceCanWrite ? spreadsheets.convert : undefined,
    onOpenArchive: openArchive, onUnarchive: unarchiveById,
    onCreateRootFolder,
    onCreateSpreadsheet: spaceCanWrite ? spreadsheets.openCreate : undefined,
    onImportSpreadsheet: spaceCanWrite ? spreadsheets.openImport : undefined,
    // The menu names a folder by its page id; the inline "new folder" row
    // is keyed by the column that shows it. Without this translation the
    // row was keyed to a bare id no column has, and New folder inside did
    // nothing a person could see.
    onNewFolderIn: (parentPageId) => openNewFolderIn(
      parentPageId ? `folder:${parentPageId}` : `space:${selectedSpaceId}`,
    ),
    onRefresh: () => void virtualQuery.refetch(),
    onUploadFiles: uploads.openPicker,
    // Injected rather than imported: the menu owns *when* a move opens, the
    // transfer wave owns what it does. Without this the item is absent, which
    // is the honest state — never an item that does nothing.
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

  // Every column is independently resizable, keyed by its *slot* (root, the
  // virtual listing, depth:0, depth:1, …) rather than by the folder in it —
  // "the second column is too narrow" is about the position, not the page.
  const { resizeFor, widthFor } = useFinderColumnWidths()

  const virtualList: FinderVirtualRow[] = virtualKind === 'latest'
    ? virtualRows(latestQuery.data)
    : virtualKind === 'shared-with-me' ? virtualRows(sharedQuery.data) : []
  const virtualQuery = virtualKind === 'latest' ? latestQuery : sharedQuery

  // No shared group in project scope: an ad-hoc space rides above column 0.
  const siblingSpaces = scope.kind === 'project'
    ? knowledge.spaces.filter((space) => space.id !== selectedSpaceId)
    : []

  const rootColumn = (
    <FinderRootBrowserColumn
      {...rootDrop}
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
    <FinderAgentsBrowserColumn
      activeAgentId={knowledge.selectedRoot?.kind === 'agent-space'
        ? knowledge.selectedRoot.agentId : undefined}
      backToRoot={backToRoot}
      columnActive={activeKey === 'virtual:agents'}
      onOpen={openAgentHome}
      query={rootQuery}
      resize={resizeFor('virtual')}
      root={rootQuery.data}
    />
  ) : null

  const agentsDirectoryActive = knowledge.selectedRoot?.kind === 'agents'
  const activeRead = orgScope && (rootColumnActive || agentsDirectoryActive)
    ? rootQuery : virtualColumnKey ? virtualQuery : pagesQuery

  const statusBar = <FinderStatusStrip
      itemCount={agentsDirectoryActive
        ? rootQuery.data?.agentHomes.length ?? 0
        : virtualColumnKey ? virtualList.length : activeRows.length}
      message={uploads.statusMessage}
      readState={activeRead.isError ? 'error' : activeRead.isLoading ? 'loading' : 'ready'}
      more={Boolean(virtualColumnKey && virtualQuery.hasNextPage)}
      selectedCount={selection.ids.length}
      showStorage={orgScope}
      single={single}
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
          kind={virtualKind ?? 'latest'}
          onBack={backToRoot}
          onOpen={(row) => {
            const inPlace = () =>
              knowledge.openPageDeepLink({ pageId: row.id, spaceId: row.home.spaceId })
            // Latest and Shared with me list folders too, and a folder is a
            // place to browse to, never a window.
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
      : levels.map((level, index) => (
        <ColumnBrowserColumn
          actions={(() => {
            // On `single` the first column is the screen and carries the whole
            // toolbar: a project's or an agent's Docs tab has no root column
            // above it, and in org scope a space is a screen of its own, so
            // the root column's New and Sort are out of sight beneath it. The
            // agent documents column additionally carries its `Open` doorway
            // on every layout. One list, never two doorways.
            const columnActions = [
              ...(single && index === 0 ? actions : []),
              ...(index === 0 && agentOpenAction ? [agentOpenAction] : []),
            ]
            return columnActions.length > 0 ? columnActions : undefined
          })()}
          // On `single` each folder column is a screen of its own and the
          // Finder's root, where the strip would otherwise sit, is the
          // underlay beneath it — so the upload strip rides in the column,
          // under its header, and only while something is uploading.
          banner={single ? statusBar : undefined}
          key={level.key}
          // A pushed layer with no way out is a trap: a folder returns to
          // its parent, a root folder's listing to the root column.
          onBack={level.depth > 0
            ? () => browseTo(pagePath.slice(0, level.depth - 1))
            : backToAgents ?? backToRoot}
          resize={resizeFor(`depth:${index}`)}
          screen={single && orgScope && index === 0}
          scrollKey={`finder:${level.key}`}
          showBack={level.depth > 0 || Boolean(backToRoot)}
          title={level.title}
        >
          <FinderFolderHost
            canWrite={spaceCanWrite}
            columnActive={activeKey === level.key}
            createFolderPending={knowledge.createFolderPending}
            creatingFolder={creatingFolderIn === level.key}
            dispatch={dispatch}
            drag={drag}
            level={level}
            onBack={level.depth > 0
              ? () => browseTo(pagePath.slice(0, level.depth - 1))
              : undefined}
            onCancelFolder={() => closeNewFolder()}
            onCreateFolder={() => openNewFolderIn(level.key)}
            onOpen={(page) => openPageIn(level, page)}
            query={pagesQuery}
            onSubmitFolder={(name) => submitFolder(level.parentPageId, name)}
            menus={menus}
            onUploadRefused={uploads.notice}
            pageById={pageById}
            pathSelectionId={pagePath[level.depth]}
            rows={rowsIn(level.parentPageId)}
            uploads={uploads.queue}
            selection={selection}
            siblingSpaces={index === 0 ? siblingSpaces : []}
            onOpenSiblingSpace={(spaceId) => knowledge.selectSpace(spaceId)}
            spaceId={selectedSpaceId ?? ''}
          />
        </ColumnBrowserColumn>
      ))),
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

  // List view is a split affordance: on `single` a column *is* one folder.
  const listView = view === 'list' && !single && !virtualColumnKey && !agentsDirectoryOpen && levels.length > 0

  // The toolbar spans the window in Columns and List, and the reading pane in
  // Tree, whose menu column runs the full height beside it. Below `split` the
  // column carries it.
  const toolbar = single ? null : (
    <ScreenHeader
      actions={actions}
      title={finderBarTitle({
        deepestFolderTitle: pathPages.at(-1)?.title,
        spaceName: spaceDisplayName ?? knowledge.selectedSpace?.name,
        virtualKind,
      })}
    />
  )

  // Scoped initial reads have no column yet. Reuse its pending/error state
  // until that scope resolves; background fetching keeps an existing space.
  const scopeReadUnavailable = scopedReadUnresolved || (!orgScope && knowledge.spacesLoadFailed)
  const treeView = !scopeReadUnavailable && view === 'tree' && !single

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[color:var(--main)] text-[color:var(--tx)]">
      {treeView ? null : toolbar}
      <div className="flex min-h-0 flex-1">
        {scopeReadUnavailable ? (
          <FinderScopeReadState query={pagesQuery} />
        ) : treeView ? (
          <FinderTreePane activePageId={knowledge.openPageId} activeRootRowId={selectedRootRowId} browseTo={browseTo}
            createFolderColumnKey={creatingFolderIn} createFolderPending={knowledge.createFolderPending} menus={menus}
            onCancelFolder={closeNewFolder} onSubmitFolder={(name) => submitFolder(activeParentPageId, name)}
            onOpenDocument={(page, path) => openFileOrDocument(page, () => knowledge.openPagePath(path))}
            onOpenRoot={openRootRow} onCreateSpace={onCreateRootFolder} pagePath={pagePath} pagesQuery={pagesQuery}
            root={rootQuery.data} rootQuery={rootQuery} rowsIn={rowsIn} selectedSpaceId={selectedSpaceId}
            scopedSpaceId={scope.kind === 'agent' ? selectedSpaceId : undefined}
            documentPane={documentPane} footer={statusBar} header={toolbar}
            onOpenAgent={openAgentHome} projectId={scope.kind === 'project' ? scope.projectId : undefined}
            virtualListing={virtualKind ? { dispatch, kind: virtualKind, openDocument,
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
                ? <Fragment key="finder-overlays">{column}{archiveDialog}{menus.dialogs}</Fragment> : column)}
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
      {spreadsheets.dialogs}
      {treeView || view === 'list' ? menus.dialogs : null}
      {treeView || view === 'list' ? archiveDialog : null}
      {transfers.prompt}
    </div>
  )
}
