import { useEffect, useMemo, useRef } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { knowledgeKeys } from './keys'
import { refreshWrittenKnowledgePage } from './written-directory'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { AttachmentRecordSchema, type AttachmentRecord } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import {
  startFileUpload,
  uploadFileWithProgress,
  type UploadProgress,
  type UploadStart,
} from '../../lib/upload-xhr'
import type { KnowledgePageRecord, KnowledgeVersionRecord } from './hooks'
import type { SpreadsheetImportResult } from './spreadsheet-hooks'
import { spreadsheetSourceFor } from '../../lib/spreadsheet-source'

export type StorageUsage = { usedBytes: string; limitBytes: string | null }
export type StorageScopeType = 'organization' | 'project' | 'team' | 'space' | 'uploader'

export const versionDownloadPath = (pageId: string, versionId: string): string =>
  `/api/knowledge-base/pages/${pageId}/versions/${versionId}/download`

export const kbAttachmentDownloadPath = (attachmentId: string): string =>
  `/api/knowledge-base/attachments/${attachmentId}/download`

type UploadVars = {
  baseVersionId?: string
  file: File
  onProgress?: (progress: UploadProgress) => void
  /**
   * The Markdown editor's autosave: `false` collapses into the person's open
   * version, `true` (leaving the editor) seals it. Omitted, an upload is its
   * own version.
   */
  version?: boolean
}

// Create a file node in a space (optionally inside a folder page).
export const useUploadFileNode = (spaceId?: string, parentPageId?: string | null) => {
  const apiClient = useApiClient()
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ file, onProgress }: UploadVars) => {
      const query = parentPageId ? `?parentPageId=${encodeURIComponent(parentPageId)}` : ''
      return uploadFileWithProgress<KnowledgePageRecord>(
        `/api/knowledge-base/spaces/${spaceId}/files${query}`,
        file,
        token,
        onProgress,
      )
    },
    onSuccess: (page) => { void refreshWrittenKnowledgePage(queryClient, apiClient, page) },
  })
}

// Upload a new version of an existing file node.
export const useUploadFileVersion = (pageId?: string, spaceId?: string) => {
  const apiClient = useApiClient()
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ baseVersionId, file, onProgress, version }: UploadVars) =>
      uploadFileWithProgress<KnowledgeVersionRecord>(
        `/api/knowledge-base/pages/${pageId}/file-version`,
        file,
        token,
        onProgress,
        {
          ...(baseVersionId ? { baseVersionId } : {}),
          ...(version === undefined ? {} : { version: String(version) }),
        },
      ),
    // Both callers say a refusal where it happened — the upload dialog's error
    // line and the Markdown editor's status line — so the app-wide toast stays quiet.
    onError: (error) => {
      if (error instanceof ApiClientError && error.code === 'KNOWLEDGE_FILE_VERSION_CONFLICT' && pageId && spaceId) {
        return refreshWrittenKnowledgePage(queryClient, apiClient, { id: pageId, spaceId }, true)
      }
    },
    onSuccess: (version) => {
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

export const useArchiveEntries = (pageId?: string, versionId?: string) => {
  const apiClient = useApiClient()
  return useQuery<ArchiveListing>({
    queryKey: knowledgeKeys.archive(pageId, versionId),
    queryFn: () => apiClient.get(`/api/knowledge-base/pages/${pageId}/versions/${versionId}/archive`),
    enabled: Boolean(pageId && versionId),
  })
}

export const useArchiveEntryText = (pageId?: string, versionId?: string, path?: string | null) => {
  const apiClient = useApiClient()
  return useQuery<{ text: string; truncated: boolean }>({
    queryKey: knowledgeKeys.archiveEntry(pageId, versionId, path),
    queryFn: () => apiClient.get(
      `/api/knowledge-base/pages/${pageId}/versions/${versionId}/archive/entry?path=${encodeURIComponent(path ?? '')}`,
    ),
    enabled: Boolean(pageId && versionId && path),
  })
}

export const useUnarchive = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ pageId, versionId }: { pageId: string; versionId: string; spaceId: string }) =>
      apiClient.post<{ folderId: string; title: string }>(
        `/api/knowledge-base/pages/${pageId}/versions/${versionId}/unarchive`, {},
      ),
    onSuccess: async (result, input) => {
      await refreshWrittenKnowledgePage(queryClient, apiClient, { id: result.folderId, spaceId: input.spaceId })
      // Extraction creates a tree; refreshing only its root leaves the new children out of loaded folder lists.
      await queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(input.spaceId) }).catch(() => undefined)
    },
  })
}

export const usePageAttachments = (pageId?: string) => {
  const apiClient = useApiClient()
  return useQuery<AttachmentRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: knowledgeKeys.attachments(pageId),
    queryFn: () => apiClient.get(`/api/knowledge-base/pages/${pageId}/attachments`, AttachmentRecordSchema.array()),
    enabled: Boolean(pageId),
  })
}

export const useUploadPageAttachment = (pageId?: string) => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ file, onProgress }: UploadVars) =>
      uploadFileWithProgress<AttachmentRecord>(
        `/api/knowledge-base/pages/${pageId}/attachments`,
        file,
        token,
        onProgress,
        undefined,
        AttachmentRecordSchema,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.attachments(pageId) })
    },
  })
}

export const useDeleteAttachment = (pageId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (attachmentId: string) =>
      apiClient.delete(`/api/knowledge-base/attachments/${attachmentId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.attachments(pageId) })
    },
  })
}

export const useStorageUsage = (scopeType: StorageScopeType = 'organization', scopeId?: string) => {
  const apiClient = useApiClient()
  return useQuery<StorageUsage>({
    placeholderData: keepPreviousData,
    queryKey: knowledgeKeys.storageUsage(scopeType, scopeId),
    queryFn: () => {
      const params = new URLSearchParams({ scopeType })
      if (scopeId) params.set('scopeId', scopeId)
      return apiClient.get(`/api/knowledge-base/storage-usage?${params.toString()}`)
    },
  })
}

// ── The Finder's upload queue (uploads-and-indexing.md §2) ──────────────────
//
// `useUploadFileNode` above is the one-file-at-a-time doorway every other
// surface uses. A queue needs three things that mutation cannot give it: the
// live request (to cancel it), the HTTP status behind a rejection (507 and 413
// mean different things to the person and to the rest of the queue), and a
// folder create that hands back the folder it made.

export type UploadFailureCode =
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'FILE_TOO_LARGE'
  | 'NETWORK'
  | 'REFUSED'

export type UploadFailure = { code: UploadFailureCode; message: string }

/**
 * Which refusal this was. `startFileUpload` rejects with the server's own
 * sentence and nothing else, so the code comes off the request that carried
 * it — the status is the only place the distinction survives.
 *
 * A status of 0 is the transport, not the server: no response ever arrived.
 */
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
  /** The name to file it under; defaults to the file's own. */
  title?: string
}

export type SpreadsheetUploadReceipt = SpreadsheetImportResult & { fileName: string }

/**
 * The queue's four calls, bound once. Passed into `useUploadQueue` rather than
 * imported by it, so the queue's ordering, concurrency and failure rules can
 * be driven by a test without an XMLHttpRequest.
 */
export type UploadDriver = {
  createFolder: (input: {
    parentPageId: string | null
    spaceId: string
    title: string
  }) => Promise<KnowledgePageRecord>
  /** A cancelled upload whose bytes already landed leaves a page behind. */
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

  return useMemo(() => ({
    createFolder: async ({ parentPageId, spaceId, title }) => {
      const page = await apiClient.post<KnowledgePageRecord>(
        `/api/knowledge-base/spaces/${spaceId}/pages`,
        { kind: 'folder', metadata: { folder: true }, parentPageId, title },
      )
      void refreshWrittenKnowledgePage(queryClient, apiClient, page)
      return page
    },
    deletePage: async (pageId) => {
      const page = await apiClient.delete<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`)
      void refreshWrittenKnowledgePage(queryClient, apiClient, page)
    },
    invalidateSpace: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.storageUsage('organization') })
    },
    startUpload: ({ file, onProgress, parentPageId, spaceId, title }) => {
      const params = new URLSearchParams()
      if (parentPageId) params.set('parentPageId', parentPageId)
      if (title) params.set('title', title)
      const query = params.toString()
      if (file.name.toLowerCase().endsWith('.wf.zip')) {
        const upload = startFileUpload<KnowledgePageRecord>({ file, onProgress, token,
          path: `/api/knowledge-base/spaces/${spaceId}/packages/import${query ? `?${query}` : ''}` })
        return { ...upload, result: upload.result.then(page => {
          void refreshWrittenKnowledgePage(queryClient, apiClient, page)
          return page
        }) }
      }
      if (onSpreadsheetImported && spreadsheetSourceFor(file.name) === 'convertible') {
        const importQuery = parentPageId ? `?parentPageId=${encodeURIComponent(parentPageId)}` : ''
        let receipt: SpreadsheetImportResult | undefined
        const upload = startFileUpload<SpreadsheetImportResult>({
          file, onProgress, token,
          path: `/api/knowledge-base/spaces/${spaceId}/spreadsheets/import${importQuery}`,
        })
        return {
          ...upload,
          result: upload.result.then(result => {
            receipt = result
            void refreshWrittenKnowledgePage(queryClient, apiClient, result.page)
            return result.page
          }),
          onComplete: () => { if (receipt) onSpreadsheetImported({ ...receipt, fileName: file.name }) },
        }
      }
      const upload = startFileUpload<KnowledgePageRecord>({
        file,
        onProgress,
        path: `/api/knowledge-base/spaces/${spaceId}/files${query ? `?${query}` : ''}`,
        token,
      })
      return { ...upload, result: upload.result.then(page => {
        void refreshWrittenKnowledgePage(queryClient, apiClient, page)
        return page
      }) }
    },
  }), [apiClient, onSpreadsheetImported, queryClient, token])
}

/**
 * Freshness for the indexing glyph, without a new realtime kind
 * (uploads-and-indexing.md §4). While the loaded list has a row the pipeline
 * is still working on, the list is re-read every 5 s; the moment none is, it
 * stops.
 *
 * `POLL_CEILING_MS` is the honesty valve: a job stuck behind a dead worker
 * would otherwise poll for the life of the tab. After ten minutes the asking
 * stops and the row keeps saying "Indexing…", which is true — something is
 * queued and nothing is happening — and is an operator's problem
 * (`queue_jobs` for `kb-extract:{pageId}:{versionId}`), not a row's.
 */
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
