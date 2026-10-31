import { useCallback, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { SpreadsheetUploadReceipt } from '../../../../facades/knowledge/file-hooks'
import {
  spreadsheetIsFilled, useSpreadsheetBootstrap,
} from '../../../../facades/knowledge/spreadsheet-hooks'
import { SpreadsheetImportDialog } from '../spreadsheet/SpreadsheetImportDialog'

/** Import receipts share the existing warnings and ready-to-open gate, after the one upload picker. */
export const useFinderUploadImports = (onOpen: (page: KnowledgePageRecord) => void) => {
  const [receipts, setReceipts] = useState<SpreadsheetUploadReceipt[]>([])
  const current = receipts[0]
  const bootstrap = useSpreadsheetBootstrap(current?.page.id, { untilFilled: true })
  const ready = spreadsheetIsFilled(bootstrap.data)
  const dismiss = () => setReceipts(previous => previous.slice(1))
  const onImported = useCallback((result: SpreadsheetUploadReceipt) => {
    setReceipts(previous => [...previous, result])
  }, [])

  return {
    onImported,
    dialogs: current ? <SpreadsheetImportDialog key={current.page.id}
      warnings={current.warnings} fileName={current.fileName}
      importing={!ready} uploading={false} progressPct={100} onPick={() => undefined} onClose={dismiss}
      onOpenImported={ready ? () => { onOpen(current.page); dismiss() } : undefined} /> : null,
  }
}
