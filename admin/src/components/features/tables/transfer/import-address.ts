import { useCallback } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { TableImportSourceRequest } from '@nessie/schemas'
import { TABLES_IMPORT_PATH } from '../paths'

// The import's place in the address, so a reload or a shared link lands on
// the same step: the source (an upload or a Documents page), the sheet, the
// table the rows go into, and once started the import itself, whose progress
// a reload picks up again; `?headings=no` reads a file without a heading
// row. Declared on the surface in navigation/tables-surfaces.ts.

export const IMPORT_PARAMS = ['into', 'document', 'upload', 'sheet', 'headings', 'import'] as const
type ImportParam = (typeof IMPORT_PARAMS)[number]

/** Documents' "Make a table from this": the import at its second step, with this page as the source. */
export const tableImportFromDocumentPath = (pageId: string): string =>
  `${TABLES_IMPORT_PATH}?${new URLSearchParams({ document: pageId })}`

export type ImportAddress = {
  into: string | null
  source: TableImportSourceRequest | null
  sheet: string | null
  /** The switch "The first row is the headings": on unless the address says `headings=no`. */
  firstRowIsHeadings: boolean
  importId: string | null
  /** Change some of the import's params, keeping the rest; null removes one. */
  set: (patch: Partial<Record<ImportParam, string | null>>) => void
}

export const useImportAddress = (): ImportAddress => {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const read = (name: ImportParam) => params.get(name) || null
  const sheet = read('sheet')
  const firstRowIsHeadings = read('headings') !== 'no'
  const sheetPart = { ...(sheet ? { sheet } : {}), ...(firstRowIsHeadings ? {} : { firstRowIsHeadings }) }
  const document = read('document')
  const upload = read('upload')
  const source: TableImportSourceRequest | null = upload ? { attachmentId: upload, ...sheetPart }
    : document ? { pageId: document, ...sheetPart } : null
  // A step is part of what the page shows, not a history entry: written with replace.
  const set = useCallback((patch: Partial<Record<ImportParam, string | null>>) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      for (const [name, value] of Object.entries(patch)) {
        if (value) next.set(name, value)
        else next.delete(name)
      }
      return next
    }, { replace: true, state })
  }, [setParams, state])
  return { into: read('into'), source, sheet, firstRowIsHeadings, importId: read('import'), set }
}
