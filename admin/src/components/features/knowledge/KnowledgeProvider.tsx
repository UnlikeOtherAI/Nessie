import { useKnowledgeRouteSelection } from './useKnowledgeRouteSelection'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { reportPushSurface } from '../../../lib/push-surface'
import {
  useEnsureMyDocsSpace,
  useEnsureProjectDocumentsSpace,
  useKnowledgePages,
  useKnowledgeSpace,
  useKnowledgeSpaces,
  type KnowledgePageRecord,
  type KnowledgeSpaceRecord,
  type NewSpaceDetails,
  type SavePageInput,
  type UpdateSpaceInput,
} from '../../../facades/knowledge/hooks'
import { useKnowledgeItemRead } from './useKnowledgeItemRead'
import { useKnowledgeDocumentRoute } from './useKnowledgeDocumentRoute'
import { useKnowledgeMutations } from './useKnowledgeMutations'
import type { PageSaveAttempt } from './page-save-attempt'
import {
  useKnowledgeNavigation,
  type KnowledgeEditorState,
  type KnowledgeSelectedRoot,
  type KnowledgeVirtualKind,
  type SpaceSettingsTarget,
} from './useKnowledgeNavigation'

export type { KnowledgeEditorState } from './useKnowledgeNavigation'
export type {
  KnowledgeSelectedRoot,
  KnowledgeVirtualKind,
} from './useKnowledgeNavigation'

type KnowledgeContextValue = {
  // Set when this provider is scoped to one project (a project's Documents
  // tab). Consumers use it to drop org-level chrome that makes no sense inside
  // a single project.
  scopeProjectId?: string
  // Set by the owning agent-detail surface, so the shared team can avoid
  // rendering a redundant "Open agent" doorway while it is already there.
  scopeAgentId?: string
  spaces: KnowledgeSpaceRecord[]
  spacePagination?: {
    canNext: boolean
    canPrevious: boolean
    label: string
    onPageChange: (page: number) => void
    onPageSizeChange: (pageSize: number) => void
    page: number
    pageCount: number
    pageSize: number
  }
  // Display readiness may include a saved projection; attention clearing waits
  // for the corresponding live read and current page facts.
  spacesLoaded: boolean
  spacesVerified: boolean
  spacesLoadFailed: boolean
  spaceReadPending: boolean
  refetchSpaces: () => unknown
  // The caller's personal "My Docs" space, read separately from the paged
  // shared-space list so its pinned doorway never vanishes on another page.
  myDocsSpace?: KnowledgeSpaceRecord | null
  /**
   * Which row of the Finder's root is open. Two of them are not spaces at all,
   * so this — not `selectedSpaceId` — is the source of truth; the space id
   * below is derived from it and left in place for every pane that only ever
   * meant "the space on screen".
   */
  selectedRoot: KnowledgeSelectedRoot
  selectedSpaceId?: string
  sharedItemAccess?: 'view' | 'edit'
  selectedSpace: KnowledgeSpaceRecord | null
  selectSpace: (spaceId: string) => void
  /** Open an agent home while retaining Agents as its route ancestor. */
  selectAgentSpace: (agentId: string, spaceId: string) => void
  /** Open Latest or Shared with me; `null` leaves the one that is open. */
  selectVirtual: (kind: KnowledgeVirtualKind | null) => void
  // A product-contributed Documents view (e.g. DeepWater's "Research") pinned in
  // the Knowledge sidebar. When set the team renders that product view
  // instead of a space's pages; selecting any space clears it.
  activeProductView?: string
  selectProductView: (view: string) => void
  createSpace: (input: NewSpaceDetails) => Promise<KnowledgeSpaceRecord>
  createSpacePending: boolean
  spaceSettings: SpaceSettingsTarget | null
  openSpaceSettings: (target: SpaceSettingsTarget) => void
  closeSpaceSettings: () => void
  updateSpace: (input: UpdateSpaceInput) => Promise<void>
  pages: KnowledgePageRecord[]
  // The selected space's page list fetch — surfaced so the filesystem browser
  // can show a real loading/error+Retry state instead of treating a failed
  // fetch as an empty space.
  pagesLoading: boolean
  pagesLoadFailed: boolean
  refetchPages: () => unknown
  rootPages: KnowledgePageRecord[]
  childrenOf: (parentPageId: string) => KnowledgePageRecord[]
  pageById: (pageId: string) => KnowledgePageRecord | undefined
  pagePath: string[]
  openPageId?: string
  browseTo: (path: string[]) => void
  openPagePath: (path: string[]) => void
  openRootPage: (pageId: string) => void
  openPageDeepLink: (input: { spaceId: string; pageId: string; replace?: boolean }) => void
  drillTo: (depth: number, childPageId: string) => void
  popTo: (depth: number) => void
  editor: KnowledgeEditorState
  // initialTitle prefills the create form's title — used by the unresolved
  // wikilink "create this page?" confirmation, which already knows the title
  // the reader typed/linked and shouldn't make them retype it.
  openCreate: (parentPageId: string | null, initialTitle?: string) => void
  openEdit: (page: KnowledgePageRecord) => void
  closeEditor: () => void
  createFolder: (parentPageId: string | null, title: string) => Promise<void>
  createFolderPending: boolean
  savePage: (input: SavePageInput, publish?: boolean, attempt?: PageSaveAttempt) => Promise<void>
  savePending: boolean
  historyPageId?: string
  openHistory: (pageId: string) => void
  closeHistory: () => void
  publishPage: (pageId: string, expectedVersionId: string, revision?: number) => void
  publishPending: boolean
  archivePage: (pageId: string) => Promise<void>
  archivePending: boolean
  restoreVersion: (input: { pageId: string; versionId: string; revision: number }) => void
  restorePending: boolean
}

const KnowledgeContext = createContext<KnowledgeContextValue | null>(null)
export const useOptionalKnowledge = () => useContext(KnowledgeContext)

export const useKnowledge = (): KnowledgeContextValue => {
  const value = useOptionalKnowledge()
  if (!value) {
    throw new Error('useKnowledge must be used within a KnowledgeProvider')
  }
  return value
}

/**
 * Resolve the space currently on screen, even when an explicit deep link
 * points outside the scoped/capped list. The detail response is authoritative
 * for permissions; list membership is only navigation state.
 */
const useDisplayedKnowledgeSpaceRead = (
  spaces: KnowledgeSpaceRecord[],
  selectedSpaceId?: string,
) => {
  const listedSpace = spaces.find((space) => space.id === selectedSpaceId)
  const detailQuery = useKnowledgeSpace(listedSpace ? undefined : selectedSpaceId)
  // keepPreviousData may still be serving the last space while this one's
  // detail is in flight. Its permissions and title must never flash here.
  return {
    space: listedSpace ?? (detailQuery.data && detailQuery.data.id === selectedSpaceId ? detailQuery.data : null),
    isSaved: !listedSpace && detailQuery.isSaved,
  }
}

export const useDisplayedKnowledgeSpace = (spaces: KnowledgeSpaceRecord[], selectedSpaceId?: string) =>
  useDisplayedKnowledgeSpaceRead(spaces, selectedSpaceId).space

// The provider is the team parameterisation seam: it wires the knowledge
// facade's queries to `useKnowledgeNavigation` (where the reader is) and
// `useKnowledgeMutations` (what a write does to that). `projectId` scopes the
// project Documents tab to that project's spaces; `spaceId` scopes an owning
// surface such as an agent Documents tab to one canonical knowledge space.
// Scoped mounts never ensure My Docs or seed first-visit example content.
export const KnowledgeProvider = ({
  agentId,
  children,
  projectId,
  spaceId,
}: {
  agentId?: string
  children: ReactNode
  projectId?: string
  spaceId?: string
}) => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const me = useOptionalAuthSession()?.me ?? null
  const spacesQuery = useKnowledgeSpaces(projectId, !spaceId)
  const myDocsQuery = useEnsureMyDocsSpace(!projectId && !spaceId)
  const listedSpaceIds = spacesQuery.items.map(space => space.id)
  if (myDocsQuery.data) listedSpaceIds.push(myDocsQuery.data.spaceId)
  const itemRead = useKnowledgeItemRead(location.pathname, listedSpaceIds)
  const spaceQuery = useKnowledgeSpace(itemRead.withholdSpace ? undefined : spaceId)
  const projectDocumentsQuery = useEnsureProjectDocumentsSpace(spaceId ? undefined : projectId)
  const myDocsSpaceQuery = useKnowledgeSpace(myDocsQuery.data?.spaceId)
  const spaces = useMemo(() => {
    const all = spaceId
      ? spaceQuery.data ? [spaceQuery.data] : []
      : spacesQuery.items
    const canonical = projectDocumentsQuery.data
    const resolved = canonical ? [canonical, ...all.filter((space) => space.id !== canonical.id)] : all
    return [...resolved].sort((left, right) => left.name.localeCompare(right.name))
  }, [projectDocumentsQuery.data, spaceId, spaceQuery.data, spacesQuery.items])

  const navigation = useKnowledgeNavigation({ navigate, scopeSpaceId: spaceId })
  const {
    activeProductView,
    editor,
    historyPageId,
    openPageId,
    pagePath,
    selectedSpaceId,
    setSelectedSpaceId,
    spaceSettings,
  } = navigation
  // A retained directory can still hold the previous selection during Back or an item jump.
  const inDirectory = !spaceId && !projectId
    && /^\/knowledge-base(?:\/(?:latest|agents|shared-with-me))?$/.test(location.pathname)
  const wholeSpaceId = itemRead.withholdSpace || inDirectory ? undefined : selectedSpaceId
  const displayedRead = useDisplayedKnowledgeSpaceRead(spaces, wholeSpaceId)
  const displayedSpace = displayedRead.space
  useKnowledgeRouteSelection(navigation, spaceId)

  const shared = itemRead.shared?.page.spaceId === selectedSpaceId ? itemRead.shared : undefined
  const sharedFolder = shared ? itemRead.sharedFolderId : undefined
  const pagesQuery = useKnowledgePages(sharedFolder ? selectedSpaceId : wholeSpaceId, sharedFolder)
  const spaceReadPending = pagesQuery.isSaved || (spaceId ? spaceQuery.isSaved
    : projectId ? projectDocumentsQuery.isSaved : displayedRead.isSaved)
  // A live space grant cannot authorize actions against a saved page revision.
  const selectedSpace = useMemo(
    () => spaceReadPending && displayedSpace
      ? { ...displayedSpace, canWrite: false, canManageAccess: false } : displayedSpace,
    [displayedSpace, spaceReadPending],
  )
  // A previous space's pages are useful to the query cache, but cannot be
  // rendered beneath the newly selected folder or used to resolve its path.
  const pages = useMemo(
    () => shared && !sharedFolder ? [shared.page]
      : pagesQuery.isPlaceholderData || (!wholeSpaceId && !sharedFolder) ? [] : pagesQuery.data ?? [],
    [pagesQuery.data, pagesQuery.isPlaceholderData, shared, sharedFolder, wholeSpaceId],
  )

  useEffect(() => {
    if (spaceId) {
      if (selectedSpaceId !== spaceId) setSelectedSpaceId(spaceId)
      return
    }
    // The Knowledge section lands on the Finder's root column, which is a real
    // screen: opening the alphabetically-first space underneath it would skip
    // past the one thing that screen exists to show. A scoped mount has no
    // root column, so there it still opens the scope's own space. A virtual
    // folder is a deliberate "no space" and must not be overwritten either.
    if (!projectId) return
    if (navigation.selectedRoot === null && projectDocumentsQuery.data) {
      setSelectedSpaceId(projectDocumentsQuery.data.id)
    }
  }, [
    navigation.selectedRoot,
    projectId,
    projectDocumentsQuery.data,
    selectedSpaceId,
    setSelectedSpaceId,
    spaceId,
    spaces,
  ])

  const { refetch: retryItem } = itemRead
  const { refetch: retryPages } = pagesQuery
  const retryExact = itemRead.failed || itemRead.pending || (!wholeSpaceId && !sharedFolder)
  const refetchPages = useCallback(() => retryExact ? retryItem() : retryPages(), [retryExact, retryItem, retryPages])
  const documentRoute = useKnowledgeDocumentRoute(navigation, pages, refetchPages, Boolean(shared), itemRead.pending)

  const pagesById = useMemo(() => {
    const map = new Map<string, KnowledgePageRecord>()
    for (const page of pages) {
      map.set(page.id, page)
    }
    return map
  }, [pages])

  // A document deep link initially knows only its own id. Once that page's
  // space is loaded, recover its ancestry so Tree can expand every parent and
  // show the selected row in place.
  useEffect(() => {
    if (!openPageId || navigation.pagePath.length !== 1 || navigation.pagePath[0] !== openPageId) return
    const target = pagesById.get(openPageId)
    if (!target) return
    const path: string[] = []
    const visited = new Set<string>()
    let current: KnowledgePageRecord | undefined = target
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      path.push(current.id)
      current = current.parentPageId ? pagesById.get(current.parentPageId) : undefined
    }
    if (path.length > 1) navigation.openPagePath(path.reverse())
  }, [navigation, openPageId, pagesById])

  const pagesByParent = useMemo(() => {
    const map = new Map<string | null, KnowledgePageRecord[]>()
    for (const page of pages) {
      const key = page.parentPageId ?? null
      const siblings = map.get(key)
      if (siblings) siblings.push(page)
      else map.set(key, [page])
    }
    for (const list of map.values()) {
      list.sort((left, right) => left.position - right.position || left.title.localeCompare(right.title))
    }
    return map
  }, [pages])

  // Trim the drill path to the leading run of pages that still exist so a
  // deleted/renamed page never leaves a dangling column.
  const validPath = useMemo(() => {
    const result: string[] = []
    for (const id of pagePath) {
      if (!pagesById.has(id)) break
      result.push(id)
    }
    return result
  }, [pagePath, pagesById])

  const rootPages = useMemo(() => pagesByParent.get(null) ?? [], [pagesByParent])
  // A breadcrumb or menu can select a folder before the route effect restores
  // its path. Keep it selected in Finder without ever mounting a reader for it.
  const validOpenPageId = openPageId && validPath.at(-1) === openPageId && pagesById.get(openPageId)?.kind !== 'folder'
    ? openPageId : undefined

  const mutations = useKnowledgeMutations({
    navigation: { ...navigation, ...documentRoute },
    pagesById,
    projectId,
    sessionProjectId: me?.context.projectId,
  })

  // Replacing history state on the same route does not leave the space.
  const { pathname, search } = location
  const reportedSpace = activeProductView ? undefined : selectedSpaceId
  useEffect(() => {
    const route = { pathname, search }
    reportPushSurface(reportedSpace ? { kind: 'knowledge_space', spaceId: reportedSpace } : null, route)
    return () => reportPushSurface(null, route)
  }, [pathname, reportedSpace, search])

  const refetchSpacesQuery = spaceId ? spaceQuery.refetch
    : projectId ? projectDocumentsQuery.refetch : spacesQuery.query.refetch
  const refetchSpaces = useCallback(() => refetchSpacesQuery(), [refetchSpacesQuery])
  const childrenOf = useCallback(
    (parentPageId: string) => pagesByParent.get(parentPageId) ?? [],
    [pagesByParent],
  )
  const pageById = useCallback((pageId: string) => pagesById.get(pageId), [pagesById])

  const spacePagination = useMemo(
    () => spaceId
      ? undefined
      : {
          canNext: spacesQuery.canNext,
          canPrevious: spacesQuery.canPrevious,
          label: spacesQuery.label,
          onPageChange: spacesQuery.onPageChange,
          onPageSizeChange: spacesQuery.onPageSizeChange,
          page: spacesQuery.page,
          pageCount: spacesQuery.pageCount,
          pageSize: spacesQuery.pageSize,
        },
    [
      spaceId,
      spacesQuery.canNext,
      spacesQuery.canPrevious,
      spacesQuery.label,
      spacesQuery.onPageChange,
      spacesQuery.onPageSizeChange,
      spacesQuery.page,
      spacesQuery.pageCount,
      spacesQuery.pageSize,
    ],
  )

  // Memoized deliberately: `useKnowledgePageDeepLink` keys its effect on the
  // callbacks published here, so a fresh object per render would re-open the
  // same `?pageId=` link forever.
  const value = useMemo<KnowledgeContextValue>(() => ({
    scopeAgentId: agentId,
    scopeProjectId: projectId,
    spaces,
    spaceReadPending,
    spacePagination,
    spacesLoaded: spaceId ? spaceQuery.isSuccess
      : projectId ? projectDocumentsQuery.isSuccess : spacesQuery.query.isSuccess,
    spacesVerified: !spaceReadPending && (spaceId ? spaceQuery.isSuccess
      : projectId ? projectDocumentsQuery.isSuccess : spacesQuery.query.isSuccess),
    spacesLoadFailed: spaceId ? spaceQuery.isError
      : projectId ? projectDocumentsQuery.isError : spacesQuery.query.isError,
    refetchSpaces,
    myDocsSpace: myDocsSpaceQuery.data ?? null,
    selectedRoot: navigation.selectedRoot,
    sharedItemAccess: shared ? shared.page.id === validOpenPageId && shared.canEditSharedPage && !spaceReadPending
      ? 'edit' : 'view' : undefined,
    selectedSpaceId,
    selectedSpace,
    selectSpace: documentRoute.selectSpace,
    selectAgentSpace: navigation.selectAgentSpace,
    selectVirtual: navigation.selectVirtual,
    activeProductView,
    selectProductView: navigation.selectProductView,
    createSpace: mutations.createSpace,
    createSpacePending: mutations.createSpacePending,
    spaceSettings,
    openSpaceSettings: navigation.openSpaceSettings,
    closeSpaceSettings: navigation.closeSpaceSettings,
    updateSpace: mutations.updateSpace,
    pages,
    pagesLoading: itemRead.pending || pagesQuery.isLoading || pagesQuery.isPlaceholderData
      || (Boolean(projectId) && !spaceId && projectDocumentsQuery.isPending),
    pagesLoadFailed: itemRead.failed || pagesQuery.isError,
    refetchPages,
    rootPages,
    childrenOf,
    pageById,
    pagePath: validPath,
    openPageId: validOpenPageId,
    browseTo: documentRoute.browseTo,
    openPagePath: documentRoute.openPagePath,
    openRootPage: documentRoute.openRootPage,
    openPageDeepLink: documentRoute.openPageDeepLink,
    drillTo: documentRoute.drillTo,
    popTo: documentRoute.popTo,
    editor,
    openCreate: navigation.openCreate,
    openEdit: navigation.openEdit,
    closeEditor: navigation.closeEditor,
    createFolder: mutations.createFolder,
    createFolderPending: mutations.createFolderPending,
    savePage: mutations.savePage,
    savePending: mutations.savePending,
    historyPageId,
    openHistory: navigation.openHistory,
    closeHistory: navigation.closeHistory,
    publishPage: mutations.publishPage,
    publishPending: mutations.publishPending,
    archivePage: mutations.archivePage,
    archivePending: mutations.archivePending,
    restoreVersion: mutations.restoreVersion,
    restorePending: mutations.restorePending,
  }), [
    activeProductView,
    itemRead.failed,
    itemRead.pending,
    shared,
    documentRoute,
    agentId,
    childrenOf,
    editor,
    historyPageId,
    mutations,
    myDocsSpaceQuery.data,
    navigation,
    pageById,
    pages,
    pagesQuery.isError,
    pagesQuery.isLoading,
    pagesQuery.isPlaceholderData,
    projectId,
    projectDocumentsQuery.isError,
    projectDocumentsQuery.isPending,
    projectDocumentsQuery.isSuccess,
    refetchPages,
    refetchSpaces,
    rootPages,
    selectedSpace,
    selectedSpaceId,
    spaceId,
    spacePagination,
    spaceQuery.isError,
    spaceQuery.isSuccess,
    spaceSettings,
    spaces,
    spaceReadPending,
    spacesQuery.query.isError,
    spacesQuery.query.isSuccess,
    validOpenPageId,
    validPath,
  ])

  return <KnowledgeContext.Provider value={value}>{children}</KnowledgeContext.Provider>
}
