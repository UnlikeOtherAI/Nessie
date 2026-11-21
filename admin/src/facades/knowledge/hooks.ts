import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { observeProductOperation } from '../../lib/product-usage'
import { useMutation } from '../../providers/useContentMutation'
import type {
  KnowledgeIndexingState,
  KnowledgePageKind,
  KnowledgePageTransferState,
  KnowledgePageSummary,
  KnowledgeSpaceResponse,
} from '@nessie/schemas'
import { KnowledgePageSummarySchema } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { knowledgeKeys } from './keys'
import { refreshWrittenKnowledgePage, refreshWrittenKnowledgeSpace } from './written-directory'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { scopedContentStorageKey } from '../../lib/team-content-context'
import { creationRecoveryStore, recoverPageCreation } from './recover-page-creation'
import type { PageCreationRecovery } from './page-creation-recovery-state'
import { useSavedKnowledgeRead, retryFailedKnowledgeRead } from './useSavedKnowledgeRead'
import { SavedKnowledgeSpaceSchema, SavedKnowledgePagesSchema, restoreKnowledgeSpace, restoreKnowledgePages } from './navigation-cache'

export type KnowledgeVersionRecord = {
  id: string
  pageId: string
  versionNumber: number
  body: string | null
  bodyRef: string | null
  attachmentId: string | null
  sourceContentHash: string | null
  authorType: 'user' | 'agent' | 'service'
  authorId: string
  changeComment: string | null
  createdAt: string
  sourceRef: string
  visibilityReason: string
  policyChainTrace: string[]
}

// Full page responses envelope the page, not its nested versions. The history
// endpoint envelopes each version instead; keep that stronger contract above.
type KnowledgeNestedVersion = Omit<KnowledgeVersionRecord, 'sourceRef' | 'visibilityReason' | 'policyChainTrace'>

// Re-exported from the shared contract rather than hand-written: this type was
// one of three independent spellings of the page kind, and the API's own
// contract was missing it entirely. A spreadsheet is one of its kinds, not a
// file node that happens to be an xlsx: the workbook is the document, and the
// xlsx rendition is only what an export or a version download serves.
export type { KnowledgePageKind } from '@nessie/schemas'

// Never hand-copy the API response here. In particular, ownerAgentId must not
// be allowed to disappear from the server contract while the UI still compiles.
export type KnowledgeSpaceRecord = KnowledgeSpaceResponse

export type KnowledgePageRecord = {
  organizationId?: string
  createdBy?: string
  taskId?: string | null
  projectId?: string
  visibility?: string
  sensitivityTier?: string
  privateToAgentId?: string | null
  userId?: string | null
  deletedAt?: string | null
  publishedReadOnly?: boolean
  /** Read-only Markdown derived from the authorized version, never an artifact/editor body. */
  researchReader?: { versionId: string; markdown: string } | null
  id: string
  spaceId: string
  title: string
  summary: string | null
  kind: KnowledgePageKind
  metadata: Record<string, unknown> | null
  parentPageId: string | null
  position: number
  status: 'draft' | 'published' | 'archived'
  labels: string[]
  latestVersion: KnowledgeNestedVersion | null
  publishedVersion: KnowledgeNestedVersion | null
  publishedVersionId: string | null
  childPageIds?: string[]
  sourceRef: string
  visibilityReason: string
  policyChainTrace: string[]
  createdAt: string
  updatedAt: string
  // Optimistic concurrency for the page row: what a rename's `If-Match` sends.
  revision?: number
  // The Finder's row fields, optional until Wave 1A computes them server-side.
  // `sizeBytes` is a decimal string because the server's value is a BigInt.
  mime?: string | null
  sizeBytes?: string | null
  shareCount?: number
  sharedByLink?: boolean
  indexing?: KnowledgeIndexingState
  // Set while a cross-space move or copy of this page is in flight: the row
  // reads "Moving…"/"Copying…" and its menu offers Get Info only.
  transfer?: KnowledgePageTransferState | null
}

type CreateSpaceInput = {
  name: string
  description?: string | null
  projectId?: string
  teamId?: string
  visibility?: KnowledgeSpaceRecord['visibility']
  sensitivityTier?: KnowledgeSpaceRecord['sensitivityTier']
  memberAgentIds?: string[]
}

export type UpdateSpaceInput = {
  spaceId: string
  name?: string
  description?: string | null
  memberAgentIds?: string[]
  memberUserIds?: string[]
  // `PATCH /spaces/:id` has always accepted this; nothing in the admin ever
  // sent it, so a folder's audience could be chosen once at creation and never
  // changed — the Rule-zero gap `SpaceSettingsDialog` now closes.
  visibility?: KnowledgeSpaceRecord['visibility']
  writeRestricted?: boolean
}

export type SavePageInput = {
  body?: string | null
  changeComment?: string | null
  // `folder` on a create is what makes an empty folder a folder. The API
  // contract accepts 'document' | 'folder'; a file node is created by the
  // upload route, never by this one.
  kind?: Extract<KnowledgePageKind, 'document' | 'folder' | 'package'>
  labels?: string[]
  metadata?: Record<string, unknown> | null
  parentPageId?: string | null
  summary?: string | null
  title: string
}

export type EnsureMyDocsResponse = { spaceId: string }

// Org-wide by default (the Knowledge section). Pass a projectId for a
// project's own Documents tab: the API narrows the list to that project on top
// of the caller's per-space read access.
export const useKnowledgeSpaces = (
  projectId?: string,
  enabled = true,
  includePersonal = false,
) => {
  return usePagedList<KnowledgeSpaceRecord>({ preferenceKey: 'documents',
    enabled,
    queryKey: knowledgeKeys.scopedSpaces(projectId),
    path: '/api/knowledge-base/spaces',
    params: { includePersonal: includePersonal ? 'true' : undefined, projectId },
  })
}

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchKnowledgeSpace = (
  apiClient: ApiClient,
  spaceId: string,
): Promise<KnowledgeSpaceRecord> =>
  apiClient.get(`/api/knowledge-base/spaces/${spaceId}`)

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchKnowledgeSpacePages = (
  apiClient: ApiClient,
  spaceId: string,
): Promise<KnowledgePageSummary[]> =>
  apiClient.get<unknown>(`/api/knowledge-base/spaces/${spaceId}/page-summaries`)
    .then(data => KnowledgePageSummarySchema.array().parse(data))

export const useKnowledgeSpace = (spaceId?: string) => {
  const apiClient = useApiClient()

  const query = useQuery<KnowledgeSpaceRecord | null>({
    enabled: Boolean(spaceId),
    queryKey: knowledgeKeys.space(spaceId),
    queryFn: () => fetchKnowledgeSpace(apiClient, spaceId ?? ''),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, knowledgeKeys.space(spaceId), knowledgeKeys.spaceNavigation(spaceId),
    SavedKnowledgeSpaceSchema, restoreKnowledgeSpace)
}

export const useKnowledgePages = (spaceId?: string, sharedRootPageId?: string) => {
  const apiClient = useApiClient()

  const key = sharedRootPageId
    ? knowledgeKeys.sharedPageSummaries(spaceId, sharedRootPageId) : knowledgeKeys.pageSummaries(spaceId)
  const query = useQuery<KnowledgePageSummary[]>({
    queryKey: key,
    queryFn: async () => sharedRootPageId
      ? z.array(KnowledgePageSummarySchema).parse(await apiClient.get(
        `/api/knowledge-base/spaces/${spaceId}/page-summaries?${new URLSearchParams({ sharedRootPageId })}`))
      : fetchKnowledgeSpacePages(apiClient, spaceId ?? ''),
    enabled: Boolean(spaceId),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, key, knowledgeKeys.pageNavigation(spaceId, sharedRootPageId),
    SavedKnowledgePagesSchema, restoreKnowledgePages)
}

export const useKnowledgePage = (pageId?: string) => {
  const apiClient = useApiClient()

  return useQuery<KnowledgePageRecord>({
    queryKey: knowledgeKeys.page(pageId),
    queryFn: () => apiClient.get(`/api/knowledge-base/pages/${pageId}`),
    enabled: Boolean(pageId),
  })
}

// Imperative counterpart to useKnowledgePage: resolves a page (and, crucially,
// its owning spaceId) on demand from just a pageId — used by pageId-only deep
// links (e.g. a DeepWater research run's `knowledgePageId`) that don't know
// which space the page lives in ahead of time. Shares the same cache entry as
// useKnowledgePage via fetchQuery, so a page opened this way is not re-fetched
// once the team subsequently renders it.
export const useKnowledgePageLookup = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (pageId: string) =>
      queryClient.fetchQuery({
        queryKey: knowledgeKeys.page(pageId),
        queryFn: () => apiClient.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`),
      }),
  })
}

export const useKnowledgeVersions = (pageId?: string) => {
  const apiClient = useApiClient()

  return useQuery<KnowledgeVersionRecord[]>({
    queryKey: knowledgeKeys.versions(pageId),
    queryFn: () => apiClient.get(`/api/knowledge-base/pages/${pageId}/versions`),
    enabled: Boolean(pageId),
  })
}

// Idempotent "ensure my personal space" call — provisions (or fetches) the
// caller's private "My Docs" space. staleTime: Infinity because the result
// never changes for the session; we only need to call it once per mount.
// `enabled` is false on project-scoped surfaces, which have no business
// provisioning the caller's personal space.
export const useEnsureMyDocsSpace = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<EnsureMyDocsResponse>({
    queryKey: knowledgeKeys.myDocs,
    queryFn: () => apiClient.post('/api/knowledge-base/my-docs', {}),
    staleTime: Infinity,
    enabled,
  })
}

// Resolve the same canonical folder as the Knowledge root. A paginated list
// may omit it, and opening a newly created project must provision it as well.
export const useEnsureProjectDocumentsSpace = (projectId?: string) => {
  const apiClient = useApiClient()
  const query = useQuery<KnowledgeSpaceRecord | null>({
    enabled: Boolean(projectId),
    queryKey: knowledgeKeys.projectDocuments(projectId),
    queryFn: () => apiClient.post(`/api/knowledge-base/projects/${projectId}/documents`, {}),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, knowledgeKeys.projectDocuments(projectId),
    knowledgeKeys.projectDocumentsNavigation(projectId),
    SavedKnowledgeSpaceSchema, restoreKnowledgeSpace)
}

export const useCreateKnowledgeSpace = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: CreateSpaceInput) =>
      apiClient.post<KnowledgeSpaceRecord>('/api/knowledge-base/spaces', input),
    onSuccess: (space) => { void refreshWrittenKnowledgeSpace(queryClient, apiClient, space.id) },
  })
}

export const useUpdateKnowledgeSpace = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: UpdateSpaceInput) => {
      const { spaceId, ...body } = input
      return apiClient.patch<KnowledgeSpaceRecord>(`/api/knowledge-base/spaces/${spaceId}`, body)
    },
    onSuccess: (space) => { void refreshWrittenKnowledgeSpace(queryClient, apiClient, space.id) },
  })
}

export const useCreateKnowledgePage = (spaceId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: SavePageInput) =>
      observeProductOperation('document_create', () =>
        apiClient.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${spaceId}/pages`, input)),
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page, true) },
  })
}

export const useRecoverKnowledgePageCreation = (spaceId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { recovery: PageCreationRecovery; values: SavePageInput; publish: boolean }) => {
      const key = scopedContentStorageKey(`knowledge-page-creation:${input.recovery.key}`)
      if (!spaceId || !key) throw new Error('No document destination is admitted')
      return recoverPageCreation({ api: apiClient, spaceId, ...input, store: creationRecoveryStore(key) })
    },
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page, true) },
  })
}

export const useUpdateKnowledgePage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: SavePageInput & { pageId: string }) => {
      const { pageId, ...body } = input
      return apiClient.patch<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`, body)
    },
    onSuccess: (page, input) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, page,
        input.body !== undefined || input.changeComment !== undefined)
    },
  })
}

/**
 * One save of an open document as it is typed
 * (docs/standards/design-system.md → "Settings save as they change"). `version`
 * false is an autosave the server collapses into the person's open version;
 * true — Publish, "Name this version…", leaving the editor — seals it.
 * `revision` is the page revision the editor last read, sent as `If-Match`.
 */
export type AutosavePageInput = SavePageInput & { pageId: string; revision?: number; version: boolean }

export const useAutosaveKnowledgePage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ pageId, revision, ...body }: AutosavePageInput) =>
      apiClient.patch<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`, body,
        revision === undefined ? undefined : { 'If-Match': String(revision) }),
    // The editor's status line says a refusal, so the app-wide toast stays quiet.
    onError: () => undefined,
    onSuccess: (page, input) => {
      const cached = queryClient.getQueryData<KnowledgePageRecord>(knowledgeKeys.page(page.id))
      // A body keystroke refreshes its content only; a seal/title/label change also projects its metadata.
      if (input.version || cached?.title !== page.title || cached?.labels.join() !== page.labels.join()) {
        void refreshWrittenKnowledgePage(queryClient, apiClient, page, true)
      } else {
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.versions(page.id) })
      }
    },
  })
}

export const usePublishKnowledgePage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { pageId: string; expectedVersionId: string }) =>
      apiClient.post<KnowledgePageRecord>(`/api/knowledge-base/pages/${input.pageId}/publish`,
        { expectedVersionId: input.expectedVersionId }),
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page, true) },
  })
}

export const useArchiveKnowledgePage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { pageId: string }) =>
      apiClient.delete<KnowledgePageRecord>(`/api/knowledge-base/pages/${input.pageId}`),
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page) },
  })
}

export const useRestoreKnowledgeVersion = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { pageId: string; versionId: string; changeComment?: string }) =>
      apiClient.post<KnowledgePageRecord>(
        `/api/knowledge-base/pages/${input.pageId}/versions/${input.versionId}/restore`,
        { changeComment: input.changeComment },
      ),
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page, true) },
  })
}
