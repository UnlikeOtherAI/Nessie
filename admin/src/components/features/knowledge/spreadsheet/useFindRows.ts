import { useEffect, useMemo, useState } from 'react'
import type { Model } from '@ironcalc/wasm'
import type { SpreadsheetSelection } from '@nessie/schemas'
import { indexFindRows, readFindRows, type FindRows } from './spreadsheet-find'

/** Keep the row index across keystrokes. A write, sheet or range change
 * invalidates it immediately, even before the effect cleans up the old scan. */
export const useFindRows = (
  model: Model | null, revision: number, sheets: { index: number }[],
  sheet: number | null, range?: SpreadsheetSelection,
) => {
  const request = useMemo(() => model && ({
    model, revision, sheets: sheet === null ? sheets.map(item => item.index) : [sheet], range,
  }), [model, revision, sheets, sheet, range])
  const [result, setResult] = useState<{ request: typeof request; rows: FindRows }>()

  useEffect(() => {
    if (!request) return
    const scan = indexFindRows(request.model, request.sheets, request.range)
    const run = () => {
      const rows = readFindRows(scan, performance.now() + 8)
      if (rows) setResult({ request, rows })
      else timer = window.setTimeout(run, 0)
    }
    let timer = window.setTimeout(run, 0)
    return () => window.clearTimeout(timer)
  }, [request])

  return result && result.request === request ? result.rows : undefined
}
