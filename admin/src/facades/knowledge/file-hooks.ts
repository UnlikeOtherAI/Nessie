import { useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { AttachmentRecordSchema, type AttachmentRecord } from '@nessie/schemas'
import { spreadsheetSourceFor } from '../../lib/spreadsheet-source'
import {
  startFileUpload,
  uploadFileWithProgress,
  type UploadProgress,
  type UploadStart,
} from '../../lib/upload-xhr'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord, KnowledgeVersionRecord } from './hooks'
import { knowledgeKeys } from './keys'
import type { SpreadsheetImportResult } from './spreadsheet-hooks'
import { refreshWrittenKnowledgePage } from './written-directory'

export type StorageUsage = { usedBytes: string; limitBytes: string | null }
export type StorageCapacity = { band: 'ok' | 'near_limit' | 'full' }
export type StorageScopeType = 'organization' | 'project' | 'team' | 'space' | 'uploader'

export const versionDownloadPath = (pageId: string, versionId: string, draftRevision: number | undefined): string =>
  withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/download`, { draftRevision: draftRevision ?? 0 })

export const kbAttachmentDownloadPath = (attachmentId: string): string =>
  `/api/v1/knowledge/attachments/${attachmentId}/download`

type UploadVars = {
  baseVersionId?: string
  baseDraftRevision?: number
  file: File
  onProgress?: (progress: UploadProgress) => void
  version?: boolean
}

export const useUploadFileNode = (spaceId?: string, parentPageId?: string | null) => {
  const apiClient = useApiClient()
  const { token } = useAuthSession()
  return useApiMutation({
    mutationFn: (_api, { file, onProgress }: UploadVars) =>
      uploadFileWithProgress<KnowledgePageRecord>(
        withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/files`, { parentPageId }),
        file,
        token,
        onProgress,
      ),
    onSuccess: (page, _v, { queryClient }) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, page)
    },
  })
}

export const useUploadFileVersion = (pageId?: string, spaceId?: string) => {
  const apiClient = useApiClient()
  const { token } = useAuthSession()
  return useApiMutation({
    mutationFn: (_api, { baseVersionId, baseDraftRevision, file, onProgress, version }: UploadVars) =>
      uploadFileWithProgress<KnowledgeVersionRecord>(
        `/api/v1/knowledge/pages/${pageId}/file-version`,
        file,
        token,
        onProgress,
        {
          ...(baseVersionId ? { baseVersionId } : {}),
          ...(baseDraftRevision === undefined ? {} : { baseDraftRevision: String(baseDraftRevision) }),
          ...(version === undefined ? {} : { version: String(version) }),
        },
      ),
    onError: (error, _v, { queryClient }) => {
      if (error instanceof ApiClientError && error.code === 'KNOWLEDGE_FILE_VERSION_CONFLICT' && pageId && spaceId) {
        return refreshWrittenKnowledgePage(queryClient, apiClient, { id: pageId, spaceId }, true)
      }
    },
    onSuccess: (version, _v, { queryClient }) => {
      if (spaceId) void refreshWrittenKnowledgePage(queryClient, apiClient, { id: version.pageId, spaceId }, true)
      else {
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.versions(pageId) })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(pageId) })
      }
    },
  })
}

export type ArchiveEntry = {
  name: string
  size: number
  compressedSize: number
  isDirectory: boolean
  isText: boolean
}
export type ArchiveListing = { entries: ArchiveEntry[]; tooLarge: boolean }

export const useArchiveEntries = (pageId: string, versionId: string, draftRevision: number) =>
  useApiQuery<ArchiveListing>({
    path: withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/archive`, { draftRevision }),
    queryKey: knowledgeKeys.archive(pageId, versionId, draftRevision),
  })

export const useArchiveEntryText = (pageId: string, versionId: string, draftRevision: number, path: string | null) =>
  useApiQuery<{ text: string; truncated: boolean }>({
    enabled: Boolean(pageId && versionId && path),
    path: withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/archive/entry`, {
      path: path ?? '', draftRevision,
    }),
    queryKey: knowledgeKeys.archiveEntry(pageId, versionId, draftRevision, path),
  })

export const useUnarchive = () => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn: (api, input: { pageId: string; versionId: string; draftRevision: number; spaceId: string }) =>
      api.post<{ folderId: string; title: string }>(
        withQueryParams(`/api/v1/knowledge/pages/${input.pageId}/versions/${input.versionId}/unarchive`,
          { draftRevision: input.draftRevision }),
        {},
      ),
    onSuccess: (result, input, { queryClient }) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, { id: result.folderId, spaceId: input.spaceId })
    },
  })
}

export const usePageAttachments = (pageId?: string) =>
  useApiQuery<AttachmentRecord[]>({
    enabled: Boolean(pageId),
    keepPrevious: true,
    queryFn: (api) => api.get(`/api/v1/knowledge/pages/${pageId}/attachments`, AttachmentRecordSchema.array()),
    queryKey: knowledgeKeys.attachments(pageId),
  })

export const useUploadPageAttachment = (pageId?: string) => {
  const { token } = useAuthSession()
  return useApiMutation({
    invalidate: [knowledgeKeys.attachments(pageId)],
    mutationFn: (_api, { file, onProgress }: UploadVars) =>
      uploadFileWithProgress<AttachmentRecord>(
        `/api/v1/knowledge/pages/${pageId}/attachments`,
        file,
        token,
        onProgress,
        undefined,
        AttachmentRecordSchema,
      ),
  })
}

export const useDeleteAttachment = (pageId?: string) =>
  useApiMutation({
    invalidate: [knowledgeKeys.attachments(pageId)],
    mutationFn: (api, attachmentId: string) => api.delete(`/api/v1/knowledge/attachments/${attachmentId}`),
  })

export const useStorageUsage = (
  scopeType: StorageScopeType = 'organization',
  scopeId?: string,
  options?: { enabled?: boolean },
) =>
  useApiQuery<StorageUsage>({
    enabled: options?.enabled ?? true,
    keepPrevious: true,
    path: withQueryParams('/api/v1/knowledge/storage-usage', { scopeType, scopeId }),
    queryKey: knowledgeKeys.storageUsage(scopeType, scopeId),
  })

export const useStorageCapacity = (enabled = true) =>
  useApiQuery<StorageCapacity>({
    enabled,
    keepPrevious: true,
    path: '/api/v1/knowledge/storage-capacity',
    queryKey: knowledgeKeys.storageCapacity(),
  })

export type UploadFailureCode = 'STORAGE_QUOTA_EXCEEDED' | 'FILE_TOO_LARGE' | 'NETWORK' | 'REFUSED'
export type UploadFailure = { code: UploadFailureCode; message: string }

export const uploadFailureFrom = (error: unknown, status: number): UploadFailure => {
  const message = error instanceof Error ? error.message : 'Upload failed'
  if (status === 507) return { code: 'STORAGE_QUOTA_EXCEEDED', message }
  if (status === 413) return { code: 'FILE_TOO_LARGE', message }
  if (status === 0) return { code: 'NETWORK', message: 'Upload failed' }
  return { code: 'REFUSED', message }
}

export type StartUploadInput = {
  file: File
  onProgress?: (progress: UploadProgress) => void
  parentPageId: string | null
  spaceId: string
  title?: string
}

export type SpreadsheetUploadReceipt = SpreadsheetImportResult & { fileName: string }

export type UploadDriver = {
  createFolder: (input: { parentPageId: string | null; spaceId: string; title: string }) => Promise<KnowledgePageRecord>
  deletePage: (pageId: string) => Promise<void>
  invalidateSpace: (spaceId: string) => void
  startUpload: (input: StartUploadInput) => UploadStart<KnowledgePageRecord> & { onComplete?: () => void }
}

export const useUploadDriver = (
  onSpreadsheetImported?: (result: SpreadsheetUploadReceipt) => void,
): UploadDriver => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const { token } = useAuthSession()

  return useMemo(() => {
    const refreshPage = (page: KnowledgePageRecord) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, page)
      return page
    }
    return {
      createFolder: async ({ parentPageId, spaceId, title }) =>
        refreshPage(
          await apiClient.post<KnowledgePageRecord>(
            `/api/v1/knowledge/spaces/${spaceId}/pages`,
            { kind: 'folder', metadata: { folder: true }, parentPageId, title },
          ),
        ),
      deletePage: async (pageId) => {
        refreshPage(await apiClient.delete<KnowledgePageRecord>(`/api/v1/knowledge/pages/${pageId}`))
      },
      invalidateSpace: () => {
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.storageUsage('organization') })
      },
      startUpload: ({ file, onProgress, parentPageId, spaceId, title }) => {
        const params = { parentPageId, title }
        if (file.name.toLowerCase().endsWith('.wf.zip')) {
          const upload = startFileUpload<KnowledgePageRecord>({
            file,
            onProgress,
            path: withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/packages/import`, params),
            token,
          })
          return { ...upload, result: upload.result.then(refreshPage) }
        }
        if (onSpreadsheetImported && spreadsheetSourceFor(file.name) === 'convertible') {
          let receipt: SpreadsheetImportResult | undefined
          const upload = startFileUpload<SpreadsheetImportResult>({
            file,
            onProgress,
            path: withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/spreadsheets/import`, { parentPageId }),
            token,
          })
          return {
            ...upload,
            result: upload.result.then((result) => {
              receipt = result
              return refreshPage(result.page)
            }),
            onComplete: () => { if (receipt) onSpreadsheetImported({ ...receipt, fileName: file.name }) },
          }
        }
        const upload = startFileUpload<KnowledgePageRecord>({
          file,
          onProgress,
          path: withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/files`, params),
          token,
        })
        return { ...upload, result: upload.result.then(refreshPage) }
      },
    }
  }, [apiClient, onSpreadsheetImported, queryClient, token])
}

export const INDEXING_POLL_MS = 5_000
export const INDEXING_POLL_CEILING_MS = 10 * 60_000

export const useIndexingRefresh = (spaceId: string | undefined, pending: boolean): void => {
  const queryClient = useQueryClient()
  const startedAt = useRef<number | null>(null)

  useEffect(() => {
    if (!spaceId || !pending) {
      startedAt.current = null
      return
    }
    startedAt.current ??= Date.now()
    const timer = setInterval(() => {
      const since = startedAt.current
      if (since !== null && Date.now() - since > INDEXING_POLL_CEILING_MS) {
        clearInterval(timer)
        return
      }
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(spaceId) })
    }, INDEXING_POLL_MS)
    return () => clearInterval(timer)
  }, [pending, queryClient, spaceId])
}
