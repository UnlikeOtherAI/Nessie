import {
  SpreadsheetBootstrapSchema,
  SpreadsheetLayoutSchema,
  type SpreadsheetBootstrap,
  type SpreadsheetLayout,
  type SpreadsheetSelection,
} from '@nessie/schemas'
import { z } from 'zod'
import { uploadFileWithProgress, type UploadProgress } from '../../lib/upload-xhr'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'

const base = '/api/v1/knowledge'

export type SpreadsheetImportWarning = { detail: string; kind: string }
export type SpreadsheetImportResult = { page: KnowledgePageRecord; warnings: SpreadsheetImportWarning[] }

export type SpreadsheetSortRequest = {
  sheet: number
  range: SpreadsheetSelection
  keys: { column: number; direction: 'asc' | 'desc' }[]
  hasHeaderRow: boolean
}

export type SpreadsheetFilterCriterion =
  | { blanks: boolean; kind: 'values'; values: string[] }
  | {
      caseSensitive?: boolean
      kind: 'condition'
      op:
        | 'between' | 'contains' | 'empty' | 'endsWith' | 'eq' | 'gt' | 'gte'
        | 'lt' | 'lte' | 'ne' | 'notContains' | 'notEmpty' | 'startsWith'
      value: string
      value2?: string
    }

export type SpreadsheetFilterModel = {
  appliedAtSeq: string
  columns: Record<number, SpreadsheetFilterCriterion>
  hiddenRows: number[]
  range: SpreadsheetSelection
  sort?: { column: number; direction: 'asc' | 'desc' }
}

// /replace returns the applied count and two arrays of cells. The panel
// only needs the count and refused addresses, never the raw formula text.
const replaceResultSchema = z.object({
  applied: z.number().int().nonnegative(),
  refused: z.array(z.object({ a1: z.string(), sheetName: z.string() })),
  truncated: z.boolean(),
})
export type SpreadsheetReplaceResult = z.infer<typeof replaceResultSchema>

export const useSpreadsheetBootstrap = (pageId?: string, options: { untilFilled?: boolean } = {}) =>
  useApiQuery<SpreadsheetBootstrap>({
    enabled: Boolean(pageId),
    gcTime: 0,
    queryFn: (api) => api.get(`${base}/pages/${pageId}/spreadsheet`, SpreadsheetBootstrapSchema),
    queryKey: knowledgeKeys.spreadsheet(pageId),
    refetchInterval: options.untilFilled
      ? (query) => ((query.state.data?.headSeq ?? 0) > 0 ? false : 800)
      : false,
    staleTime: Number.POSITIVE_INFINITY,
  })

export const spreadsheetIsFilled = (bootstrap?: SpreadsheetBootstrap): boolean => (bootstrap?.headSeq ?? 0) > 0

const spaceInvalidation = (spaceId?: string) => [knowledgeKeys.pages(spaceId), knowledgeKeys.myDocs] as const

export const useCreateSpreadsheet = (spaceId?: string) =>
  useApiMutation({
    invalidate: spaceInvalidation(spaceId),
    mutationFn: (api, { parentPageId, ...input }: { parentPageId?: string | null; taskId?: string; title: string }) =>
      api.post<KnowledgePageRecord>(`${base}/spaces/${spaceId}/spreadsheets`, {
        ...input,
        ...(parentPageId ? { parentPageId } : {}),
      }),
  })

export const useImportSpreadsheet = (spaceId?: string) => {
  const { token } = useAuthSession()
  return useApiMutation({
    invalidate: spaceInvalidation(spaceId),
    mutationFn: (_api, { file, onProgress, parentPageId }: {
      file: File
      onProgress?: (progress: UploadProgress) => void
      parentPageId?: string
    }) =>
      uploadFileWithProgress<SpreadsheetImportResult>(
        withQueryParams(`${base}/spaces/${spaceId}/spreadsheets/import`, { parentPageId }),
        file,
        token,
        onProgress,
      ),
  })
}

export const useConvertToSpreadsheet = (spaceId?: string) =>
  useApiMutation({
    invalidate: spaceInvalidation(spaceId),
    mutationFn: (api, pageId: string) =>
      api.post<SpreadsheetImportResult>(`${base}/pages/${pageId}/convert-to-spreadsheet`),
  })

export const useSaveSpreadsheetVersion = (pageId?: string) =>
  useApiMutation({
    invalidate: [knowledgeKeys.versions(pageId), knowledgeKeys.page(pageId)],
    mutationFn: (api, input: { changeComment: string }) =>
      api.post(`${base}/pages/${pageId}/spreadsheet/versions`, input),
  })

export const useRestructureSpreadsheet = (pageId?: string) =>
  useApiMutation({
    mutationFn: (api, input: SpreadsheetSortRequest & { action: 'sort' }) =>
      api.post(`${base}/pages/${pageId}/spreadsheet/structure`, input),
  })

export const useSpreadsheetFilter = (pageId?: string, sheet?: number) =>
  useApiQuery<SpreadsheetFilterModel | null>({
    enabled: Boolean(pageId) && sheet !== undefined,
    queryFn: async (api) => {
      const envelope = await api.get<{ filter: SpreadsheetFilterModel | null; sheet: number }>(
        `${base}/pages/${pageId}/spreadsheet/filters/${sheet}`,
      )
      return envelope?.filter ?? null
    },
    queryKey: knowledgeKeys.spreadsheetFilter(pageId, sheet),
  })

/** Only a first filter needs the sheet's used extent. A saved filter already carries its range. */
export const useFilterLayout = (pageId: string, sheet: number, enabled: boolean) =>
  useApiQuery<SpreadsheetLayout>({
    enabled,
    path: withQueryParams(`${base}/pages/${pageId}/spreadsheet/layout`, { sheet }),
    schema: SpreadsheetLayoutSchema,
    queryKey: [...knowledgeKeys.spreadsheet(pageId), 'filter-layout', sheet],
    staleTime: 0,
    refetchOnWindowFocus: false,
  })

export const useSetSpreadsheetFilter = (pageId?: string) => {
  const filterKey = (sheet: number) => [knowledgeKeys.spreadsheetFilter(pageId, sheet)] as const
  return {
    clear: useApiMutation({
      mutationFn: (api, sheet: number) => api.delete(`${base}/pages/${pageId}/spreadsheet/filters/${sheet}`),
      invalidate: (_d, sheet: number) => filterKey(sheet),
    }),
    reapply: useApiMutation({
      mutationFn: (api, sheet: number) => api.post(`${base}/pages/${pageId}/spreadsheet/filters/${sheet}/reapply`),
      invalidate: (_d, sheet: number) => filterKey(sheet),
    }),
    set: useApiMutation({
      mutationFn: (api, { model, sheet }: { model: SpreadsheetFilterModel; sheet: number }) =>
        api.put(`${base}/pages/${pageId}/spreadsheet/filters/${sheet}`, model),
      invalidate: (_d, { sheet }: { model: SpreadsheetFilterModel; sheet: number }) => filterKey(sheet),
    }),
  }
}

export const useReplaceInSpreadsheet = (pageId?: string) =>
  useApiMutation({
    mutationFn: (
      api,
      input: {
        all: boolean
        inFormulas: boolean
        matchCase: boolean
        query: string
        regex: boolean
        replacement: string
        scope: 'range' | 'sheet' | 'workbook'
        selection?: SpreadsheetSelection
        sheet: number
        wholeCell: boolean
      },
    ) => api.post(`${base}/pages/${pageId}/spreadsheet/replace`, input, undefined, replaceResultSchema),
  })

export const spreadsheetExportPath = (
  pageId: string,
  format: 'csv' | 'xlsx',
  options: { sheet?: number; versionId?: string } = {},
): string =>
  withQueryParams(`${base}/pages/${pageId}/spreadsheet/export`, {
    format,
    sheet: options.sheet,
    versionId: options.versionId,
  })
