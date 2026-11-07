import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import type { SpreadsheetBootstrap } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { WorkbookHost, type WorkbookSession } from '../../src/components/features/knowledge/spreadsheet/WorkbookHost'
import { buildWorkbook, encodeBase64, initSpreadsheetEngine } from '../../src/components/features/knowledge/spreadsheet/workbook-engine'
import type { BridgeFlush } from '../../src/components/features/knowledge/spreadsheet/spreadsheet-model-bridge'
// The fixture compiler disables asset inlining to preserve this same-origin fetch.
import icalcUrl from '../../test/fixtures/q3-forecast.icalc?url'

await initializeLocalization()
await initSpreadsheetEngine()
if (new URL(icalcUrl, location.href).origin !== location.origin) throw new Error('Workbook fixture asset must be same-origin')
const response = await fetch(icalcUrl)
const buffer: ArrayBuffer = await response.arrayBuffer()
const bytes = new Uint8Array(buffer)
const base = { batches: [], engineVersion: '0.8.3', headSeq: 0,
  pageId: '78000000-0000-4000-8000-000000000021', revision: 1,
  sheets: [{ color: null, hidden: false, index: 0, name: 'Sheet1' }],
  snapshot: { bytes: encodeBase64(bytes), seq: 0 }, title: 'Workbook practice',
  viewer: { actor: { color: '#2563eb', displayName: 'Fixture',
    id: '78000000-0000-4000-8000-000000000022', type: 'user' }, canWrite: true } } as SpreadsheetBootstrap
const prepared = buildWorkbook(base).model
prepared.setUserInput(0, 3, 1, 'HIDDEN_ROW_SENTINEL')
prepared.setRowsHidden(0, 3, 3, true)
prepared.setUserInput(0, 1, 4, 'HIDDEN_COLUMN_SENTINEL')
prepared.setColumnsHidden(0, 4, 4, true)
prepared.setUserInput(0, 100, 26, 'OFFSCREEN_SENTINEL')
prepared.newSheet()
prepared.renameSheet(1, 'Another sheet')
prepared.newSheet()
prepared.renameSheet(2, 'HIDDEN_SHEET_SENTINEL')
prepared.setSelectedSheet(0)
prepared.hideSheet(2)
prepared.setSelectedCell(1, 1)
prepared.evaluate()
const bootstrap = { ...base, snapshot: { bytes: encodeBase64(prepared.toBytes()), seq: 0 } }
prepared.free()

let session: WorkbookSession | null = null
let epoch = crypto.randomUUID()
const flushes: BridgeFlush[] = []
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  showHelp: () => false, back: () => undefined, onCapabilitiesChanged: () => { epoch = crypto.randomUUID() } })
Object.assign(window, { __workbookSiteAgentFixture: {
  inspect: () => tools.inspect(),
  execute: (input: unknown) => tools.execute('page_tool_execute', input),
  read: (row: number, column: number, sheet = 0) => session?.model.getFormattedCellValue(sheet, row, column),
  style: (row: number, column: number) => session?.model.getCellStyle(0, row, column).style,
  selection: () => session?.model.getSelectedView(),
  flushes: () => flushes.map((flush) => flush.intents),
} })

const Fixture = () => {
  const [editable, setEditable] = useState(true)
  const [current, setCurrent] = useState(0)
  const [overlay, setOverlay] = useState(false)
  useEffect(() => () => tools.dispose(), [])
  return <main className="spreadsheet-pane flex h-dvh min-h-0 flex-col bg-[var(--main)] text-[color:var(--tx)]">
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sep)] p-3">
      <h1 className="mr-auto font-semibold">Workbook practice {current + 1}</h1>
      <button className="admin-button admin-button-secondary min-h-11" onClick={() => setEditable((value) => !value)}>
        {editable ? 'Make read only' : 'Allow editing'}
      </button>
      <button className="admin-button admin-button-secondary min-h-11" onClick={() => setCurrent((value) => value + 1)}>
        Another document
      </button>
      <button className="admin-button admin-button-secondary min-h-11" onClick={() => setOverlay(true)}>Open dialog</button>
    </header>
    <div className="flex min-h-0 flex-1 flex-col" data-format-bar={innerWidth < 480 ? 'hidden' : 'shown'} inert={overlay}>
      <WorkbookHost bootstrap={{ ...bootstrap, pageId: `78000000-0000-4000-8000-${String(current + 30).padStart(12, '0')}` }}
        canEdit={editable} key={current} onFlush={(flush) => flushes.push(flush)}
        onSession={(value) => { session = value }} />
    </div>
    {overlay ? <dialog className="fixed inset-0 m-auto border border-[var(--sep)] bg-[var(--panel)] p-5 text-[var(--tx)]"
      open><p>Only this dialog is available.</p><button className="admin-button admin-button-secondary min-h-11"
        onClick={() => setOverlay(false)}>Close dialog</button></dialog> : null}
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
