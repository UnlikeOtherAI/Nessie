import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  KnowledgePageSummarySchema,
  type KnowledgeIndexingState,
  type KnowledgePageKind,
  type KnowledgePageSummary,
  type KnowledgePageTransferState,
  type KnowledgeSpaceResponse,
} from '@nessie/schemas'
import { observeProductOperation } from '../../lib/product-usage'
import { scopedContentStorageKey } from '../../lib/team-content-context'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { fetchKnowledgeSpace, fetchKnowledgeSpacePages } from './fetchers'
import { knowledgeKeys } from './keys'
import {
  restoreKnowledgePages,
  restoreKnowledgeSpace,
  SavedKnowledgePagesSchema,
  SavedKnowledgeSpaceSchema,
} from './navigation-cache'
import type { PageCreationRecovery } from './page-creation-recovery-state'
import { creationRecoveryStore, recoverPageCreation } from './recover-page-creation'
import { retryFailedKnowledgeRead, useSavedKnowledgeRead } from './useSavedKnowledgeRead'
import { retireArchivedKnowledgePage, retireArchivedKnowledgeSpace } from './directory-realtime'
import { refreshWrittenKnowledgePage, refreshWrittenKnowledgeSpace } from './written-directory'

export { fetchKnowledgeSpace, fetchKnowledgeSpacePages }
export type { KnowledgePageKind } from '@nessie/schemas'

export type KnowledgeVersionRecord = {
  id: string
  pageId: string
  versionNumber: number
  draftRevision?: number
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

type KnowledgeNestedVersion = Omit<KnowledgeVersionRecord, 'sourceRef' | 'visibilityReason' | 'policyChainTrace'>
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
  researchReader?: { versionId: string; markdown: string } | null
  id: string
  spaceId: string
  title: string
  summary: string | null
  kind: KnowledgePageKind
  documentRole?: string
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
  revision?: number
  mime?: string | null
  sizeBytes?: string | null
  shareCount?: number
  sharedByLink?: boolean
  indexing?: KnowledgeIndexingState
  transfer?: KnowledgePageTransferState | null
}

export type NewSpaceDetails = { name: string; memberAgentIds: string[] } & (
  | { visibility: 'project'; projectId: string }
  | { visibility: Exclude<KnowledgeSpaceRecord['visibility'], 'project'> }
)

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
  visibility?: KnowledgeSpaceRecord['visibility']
  writeRestricted?: boolean
}

export type SavePageInput = {
  body?: string | null
  changeComment?: string | null
  kind?: Extract<KnowledgePageKind, 'document' | 'folder' | 'package'>
  labels?: string[]
  metadata?: Record<string, unknown> | null
  parentPageId?: string | null
  summary?: string | null
  title: string
}

export type EnsureMyDocsResponse = { spaceId: string }

export const useKnowledgeSpaces = (projectId?: string, enabled = true, includePersonal = false) =>
  usePagedList<KnowledgeSpaceRecord>({
    preferenceKey: 'documents',
    enabled,
    queryKey: knowledgeKeys.scopedSpaces(projectId),
    path: '/api/v1/knowledge/spaces',
    params: { includePersonal: includePersonal ? 'true' : undefined, projectId },
  })

export const useKnowledgeSpace = (spaceId?: string) => {
  const query = useApiQuery<KnowledgeSpaceRecord | null>({
    enabled: Boolean(spaceId),
    queryFn: (api) => fetchKnowledgeSpace(api, spaceId ?? ''),
    queryKey: knowledgeKeys.space(spaceId),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(
    query,
    knowledgeKeys.space(spaceId),
    knowledgeKeys.spaceNavigation(spaceId),
    SavedKnowledgeSpaceSchema,
    restoreKnowledgeSpace,
  )
}

export const useKnowledgePages = (spaceId?: string, sharedRootPageId?: string) => {
  const key = sharedRootPageId
    ? knowledgeKeys.sharedPageSummaries(spaceId, sharedRootPageId)
    : knowledgeKeys.pageSummaries(spaceId)
  const query = useApiQuery<KnowledgePageSummary[]>({
    enabled: Boolean(spaceId),
    queryFn: async (api) => sharedRootPageId
      ? z.array(KnowledgePageSummarySchema).parse(
        await api.get(withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/page-summaries`, { sharedRootPageId })),
      )
      : fetchKnowledgeSpacePages(api, spaceId ?? ''),
    queryKey: key,
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(
    query,
    key,
    knowledgeKeys.pageNavigation(spaceId, sharedRootPageId),
    SavedKnowledgePagesSchema,
    restoreKnowledgePages,
  )
}

export const useKnowledgePage = (pageId?: string) =>
  useApiQuery<KnowledgePageRecord>({
    enabled: Boolean(pageId),
    path: `/api/v1/knowledge/pages/${pageId}`,
    queryKey: knowledgeKeys.page(pageId),
  })

export const useKnowledgePageLookup = () => {
  const queryClient = useQueryClient()
  return useApiMutation({
    mutationFn: (api, pageId: string) =>
      queryClient.fetchQuery({
        // A link can outlive a personal share. Recheck access even after a recent visit.
        staleTime: 0,
        queryKey: knowledgeKeys.page(pageId),
        queryFn: () => api.get<KnowledgePageRecord>(`/api/v1/knowledge/pages/${pageId}`),
      }),
  })
}

export const useKnowledgeVersions = (pageId?: string) =>
  useApiQuery<KnowledgeVersionRecord[]>({
    enabled: Boolean(pageId),
    path: `/api/v1/knowledge/pages/${pageId}/versions`,
    queryKey: knowledgeKeys.versions(pageId),
  })

export const useEnsureMyDocsSpace = (enabled = true) =>
  useApiQuery<EnsureMyDocsResponse>({
    enabled,
    queryFn: (api) => api.post('/api/v1/knowledge/my-docs', {}),
    queryKey: knowledgeKeys.myDocs,
    staleTime: Infinity,
  })

export const useEnsureProjectDocumentsSpace = (projectId?: string) => {
  const query = useApiQuery<KnowledgeSpaceRecord | null>({
    enabled: Boolean(projectId),
    queryFn: (api) => api.post(`/api/v1/knowledge/projects/${projectId}/documents`, {}),
    queryKey: knowledgeKeys.projectDocuments(projectId),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(
    query,
    knowledgeKeys.projectDocuments(projectId),
    knowledgeKeys.projectDocumentsNavigation(projectId),
    SavedKnowledgeSpaceSchema,
    restoreKnowledgeSpace,
  )
}

const useSpaceMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<KnowledgeSpaceRecord>,
) => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn,
    onSuccess: (space, _v, { queryClient }) => {
      void refreshWrittenKnowledgeSpace(queryClient, apiClient, space.id)
    },
  })
}

const usePageMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<KnowledgePageRecord>,
  refreshVersions: boolean | ((input: TInput) => boolean) = false,
) => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn,
    onSuccess: (page, input, { queryClient }) => {
      const includeVersions = typeof refreshVersions === 'function' ? refreshVersions(input) : refreshVersions
      void refreshWrittenKnowledgePage(queryClient, apiClient, page, includeVersions)
    },
  })
}

export const useCreateKnowledgeSpace = () =>
  useSpaceMutation<CreateSpaceInput>((api, input) => api.post('/api/v1/knowledge/spaces', input))

export const useArchiveKnowledgeSpace = () =>
  useApiMutation<KnowledgeSpaceRecord, string>({
    mutationFn: (api, spaceId) => api.delete(`/api/v1/knowledge/spaces/${spaceId}`),
    onSuccess: (_space, spaceId, { queryClient }) => retireArchivedKnowledgeSpace(queryClient, spaceId),
  })

export const useUpdateKnowledgeSpace = () =>
  useSpaceMutation<UpdateSpaceInput>((api, { spaceId, ...body }) =>
    api.patch(`/api/v1/knowledge/spaces/${spaceId}`, body))

export const useCreateKnowledgePage = (spaceId?: string) =>
  usePageMutation<SavePageInput>(
    (api, input) =>
      observeProductOperation('document_create', () =>
        api.post<KnowledgePageRecord>(`/api/v1/knowledge/spaces/${spaceId}/pages`, input)),
    true,
  )

export const useRecoverKnowledgePageCreation = (spaceId?: string) =>
  usePageMutation<{ recovery: PageCreationRecovery; values: SavePageInput; publish: boolean }>(
    (api, input) => {
      const key = scopedContentStorageKey(`knowledge-page-creation:${input.recovery.key}`)
      if (!spaceId || !key) throw new Error('No document destination is admitted')
      return recoverPageCreation({ api, spaceId, ...input, store: creationRecoveryStore(key) })
    },
    true,
  )

export const useUpdateKnowledgePage = () =>
  usePageMutation<SavePageInput & { pageId: string }>(
    (api, { pageId, ...body }) => api.patch(`/api/v1/knowledge/pages/${pageId}`, body),
    (input) => input.body !== undefined || input.changeComment !== undefined,
  )

export type AutosavePageInput = SavePageInput & { pageId: string; revision?: number; version: boolean }

export const useAutosaveKnowledgePage = () => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn: (api, { pageId, revision, ...body }: AutosavePageInput) =>
      api.patch<KnowledgePageRecord>(
        `/api/v1/knowledge/pages/${pageId}`,
        body,
        revision === undefined ? undefined : { 'If-Match': String(revision) },
      ),
    onError: () => undefined,
    onSuccess: (page, input, { queryClient }) => {
      const cached = queryClient.getQueryData<KnowledgePageRecord>(knowledgeKeys.page(page.id))
      if (input.version || cached?.title !== page.title || cached?.labels.join() !== page.labels.join()) {
        void refreshWrittenKnowledgePage(queryClient, apiClient, page, true)
      } else {
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.versions(page.id) })
      }
    },
  })
}

export const usePublishKnowledgePage = () =>
  usePageMutation<{ pageId: string; expectedVersionId: string; expectedDraftRevision?: number; revision?: number }>(
    (api, { pageId, revision, ...body }) =>
      api.post(`/api/v1/knowledge/pages/${pageId}/publish`, body,
        revision === undefined ? undefined : { 'If-Match': String(revision) }),
    true,
  )

export const useArchiveKnowledgePage = () =>
  useApiMutation<KnowledgePageRecord, { pageId: string }>({
    mutationFn: (api, input) => api.delete(`/api/v1/knowledge/pages/${input.pageId}`),
    onSuccess: (page, _input, { queryClient }) => {
      void retireArchivedKnowledgePage(queryClient, page)
    },
  })

export const useRestoreKnowledgeVersion = () =>
  usePageMutation<{ pageId: string; versionId: string; changeComment?: string; revision?: number }>(
    (api, input) =>
      api.post(`/api/v1/knowledge/pages/${input.pageId}/versions/${input.versionId}/restore`, {
        changeComment: input.changeComment,
      }, input.revision === undefined ? undefined : { 'If-Match': String(input.revision) }),
    true,
  )
