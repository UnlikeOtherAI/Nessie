import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  ApiErrorSchema, TableImportProposalSchema, TableImportSchema,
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

/**
 * Read a file or a document and propose its columns, their types and why,
 * three values of each, the row count and a workbook's sheets. Nothing is
 * stored and no database is made; send it again with another `sheet` to read
 * another sheet.
 */
export const usePreviewTableImport = () => {
  const api = useApiClient()
  return useMutation({
    mutationFn: (source: TableImportSourceRequest) =>
      api.post('/api/v1/tables/imports/preview', source, undefined, TableImportProposalSchema),
  })
}

/**
 * Start an import: the source again, the reviewed mapping, and a new table's
 * name or the table to add to. A team's first import also makes its
 * database, and is repeated by itself while that is being made. Answers the
 * queued import; `useTableImport(import.id)` follows it.
 */
export const useStartTableImport = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (start: TableImportStartRequest) =>
      api.post('/api/v1/tables/imports', start, undefined, TableImportSchema),
    ...GETTING_READY_RETRY,
    onSuccess: async (started) => {
      client.setQueryData(tableKeys.import(started.id), started)
      await client.invalidateQueries({ queryKey: tableKeys.list })
    },
  })
}

const RUNNING: ReadonlySet<string> = new Set(['queued', 'running'])

/** An import's progress and skipped rows: read again every second while it runs. */
export const useTableImport = (importId: string | undefined) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useQuery({
    enabled: Boolean(importId),
    queryKey: tableKeys.import(importId ?? ''),
    queryFn: async () => {
      const current = await api.get(`/api/v1/tables/imports/${encodeURIComponent(importId ?? '')}`, TableImportSchema)
      // The rows it inserted show in the table once it is done.
      if (!RUNNING.has(current.state)) await client.invalidateQueries({ queryKey: tableKeys.rows(current.tableId) })
      return current
    },
    refetchInterval: (query) => RUNNING.has(query.state.data?.state ?? '') ? 1_000 : false,
  })
}
