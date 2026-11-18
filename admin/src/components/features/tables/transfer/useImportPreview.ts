import { useEffect, useRef } from 'react'
import type { TableImportSourceRequest } from '@nessie/schemas'
import { claimError } from '../../../../lib/claimed-errors'
import { usePreviewTableImport } from '../api'

/**
 * Read the file in the address once per source and sheet: its columns, their
 * suggested types, three values of each, the rows and a workbook's sheets.
 * Nothing is stored and no database is made. The step shows its own sentence
 * for a refusal, so the error is claimed.
 */
export const useImportPreview = (source: TableImportSourceRequest | null) => {
  const preview = usePreviewTableImport()
  const { mutate } = preview
  const key = source ? JSON.stringify(source) : ''
  const asked = useRef('')
  useEffect(() => {
    if (!key || asked.current === key) return
    asked.current = key
    mutate(JSON.parse(key) as TableImportSourceRequest, { onError: claimError })
  }, [key, mutate])
  // An answer for another source than the address names is not this step's.
  const current = asked.current === key && !preview.isPending
  return { proposal: current ? preview.data : undefined, error: current ? preview.error : null, key }
}
