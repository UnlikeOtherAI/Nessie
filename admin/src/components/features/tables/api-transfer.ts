import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  ApiErrorSchema, TableImportSchema,
  type TableExportRequest, type TableImportSourceRequest, type TableImportStartRequest,
} from '@nessie/schemas'
import { tableKeys } from '../../../facades/tables/keys'
import { getBaseUrl } from '../../../lib/api-client'
import { readTeamContentContext } from '../../../lib/team-content-context'
import { saveDownloadBlob } from '../../../lib/uploads'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { GETTING_READY_RETRY, tablePath } from './api-tables'

// Import into a table and export out of one.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

/** The file name the server gives the download, else the one the caller chose. */
const downloadName = (header: string | null, fallback: string): string => {
  const encoded = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) return decodeURIComponent(encoded)
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? fallback
}

/**
 * Export a table, or every row a query matches, and hand the file to the
 * browser or the native shell. A refusal keeps its table code, so the dialog
 * says which one (`tableRefusalMessage`).
 */
export const exportTable = async (
  token: string | null, tableId: string, request: TableExportRequest, fallbackName: string,
): Promise<void> => {
  const context = readTeamContentContext()
  const headers = new Headers({ 'content-type': 'application/json' })
  if (token) headers.set('authorization', `Bearer ${token}`)
  const response = await fetch(`${getBaseUrl()}${tablePath(tableId)}/export`, {
    body: JSON.stringify(request), headers, method: 'POST', signal: context.signal,
  })
  if (!response.ok) {
    const parsed = ApiErrorSchema.safeParse(await response.json().catch(() => null))
    throw new ApiClientError(parsed.success ? parsed.data.error.message : 'Export refused',
      parsed.success ? parsed.data.error.code : undefined, response.status,
      parsed.success ? parsed.data.error.details : undefined)
  }
  const name = downloadName(response.headers.get('content-disposition'), `${fallbackName}.${request.format}`)
  await saveDownloadBlob(await response.blob(), name, context)
}

/** The export as a mutation, so a button can show "Preparing your file…" while it runs. */
export const useExportTable = (tableId: string) => {
  const { token } = useAuthSession()
  return useMutation({
    mutationFn: ({ request, name }: { request: TableExportRequest; name: string }) =>
      exportTable(token, tableId, request, name),
  })
}

/** Read a file or a document and propose its columns and types; nothing is imported yet. */
export const useStageTableImport = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (source: TableImportSourceRequest) =>
      api.post('/api/tables/imports', source, undefined, TableImportSchema),
    onSuccess: (staged) => client.setQueryData(tableKeys.import(staged.id), staged),
  })
}

const RUNNING: ReadonlySet<string> = new Set(['queued', 'running'])

/** The proposal, then the import's progress: read again every second while it runs. */
export const useTableImport = (importId: string | undefined) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(importId),
    queryKey: tableKeys.import(importId ?? ''),
    queryFn: () => api.get(`/api/tables/imports/${encodeURIComponent(importId ?? '')}`, TableImportSchema),
    refetchInterval: (query) => RUNNING.has(query.state.data?.state ?? '') ? 1_000 : false,
  })
}

/**
 * Start an import with the reviewed mapping. A team's first import also makes
 * its database, and is repeated by itself while that is being made.
 */
export const useStartTableImport = (importId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (start: TableImportStartRequest) =>
      api.post(`/api/tables/imports/${encodeURIComponent(importId)}/start`, start, undefined, TableImportSchema),
    ...GETTING_READY_RETRY,
    onSuccess: async (started) => {
      client.setQueryData(tableKeys.import(started.id), started)
      await client.invalidateQueries({ queryKey: tableKeys.list })
    },
  })
}
