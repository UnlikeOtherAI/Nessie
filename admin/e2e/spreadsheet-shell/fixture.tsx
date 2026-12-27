import { MemoryRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
// The Phase 3a stub harness.
//
// Phase 2's routes do not exist yet, so the pane is driven against
// `SpreadsheetBootstrapSchema` with a stubbed `fetch`: the snapshot is the
// checked-in `.icalc` fixture, built by `createNodeModel(...).toBytes()`, which
// is exactly what the bootstrap route will serve. Everything above the wire —
// the lazy chunk boundary, the engine, the bridge, the theme, the action bar,
// the dialogs and the phone layout — is the real thing.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SpreadsheetFilterModelSchema, type SpreadsheetFilterModel } from '@nessie/schemas'
import { lazy, StrictMode, Suspense, useState } from 'react'
import { createRoot } from 'react-dom/client'

import icalcUrl from '../../test/fixtures/q3-forecast.icalc?url'
import {
  cellRect,
} from '../../src/components/features/knowledge/spreadsheet/spreadsheet-geometry'
import type { WorkbookSession } from '../../src/components/features/knowledge/spreadsheet/WorkbookHost'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

// The whole IronCalc surface sits behind this one dynamic import, exactly as
// `KnowledgeDocumentPane` lazy()-imports the real pane — which is what the
// network-log assertion in run.mjs measures.
const SpreadsheetPane = lazy(
  () => import('../../src/components/features/knowledge/spreadsheet/SpreadsheetPane'),
)

const PAGE_ID = '00000000-0000-4000-8000-000000000001'
const USER_ID = '00000000-0000-4000-8000-000000000105'
const TIMESTAMP = '2026-09-16T10:00:00.000Z'

const page = {
  childPageIds: [],
  createdAt: TIMESTAMP,
  id: PAGE_ID,
  kind: 'spreadsheet',
  labels: [],
  latestVersion: null,
  metadata: null,
  parentPageId: null,
  policyChainTrace: [],
  position: 0,
  publishedVersion: null,
  publishedVersionId: null,
  sourceRef: 'fixture',
  spaceId: '00000000-0000-4000-8000-000000000002',
  status: 'published',
  summary: null,
  title: 'Q3 Forecast',
  updatedAt: TIMESTAMP,
  visibilityReason: 'fixture',
} as unknown as KnowledgePageRecord

const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: {
    bootstrapMode: false,
    organizationId: '00000000-0000-4000-8000-000000000102',
    projectId: '00000000-0000-4000-8000-000000000103',
    teamId: '00000000-0000-4000-8000-000000000104',
  },
  session: { issuedAt: TIMESTAMP, sessionId: 'spreadsheet-shell-e2e' },
  user: {
    displayName: 'Taylor',
    email: 'taylor@example.test',
    id: USER_ID,
    roleIds: ['owner'],
    superAdmin: false,
  },
}

const version = (versionNumber: number, authorType: 'agent' | 'user', changeComment: string) => ({
  attachmentId: null,
  authorId: authorType === 'agent' ? 'agent-1' : USER_ID,
  authorType,
  body: null,
  bodyRef: null,
  changeComment,
  createdAt: TIMESTAMP,
  id: `00000000-0000-4000-8000-00000000010${versionNumber}`,
  pageId: PAGE_ID,
  policyChainTrace: [],
  sourceContentHash: null,
  sourceRef: 'fixture',
  versionNumber,
  visibilityReason: 'fixture',
})

const base64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Awaited in two steps: chained through `.then`, the argument widened to
// `ArrayBuffer | Iterable<number>` and no `Uint8Array` overload took it.
const icalcResponse = await fetch(icalcUrl)
const snapshot = base64(new Uint8Array(await icalcResponse.arrayBuffer()))
const options = new URLSearchParams(window.location.search)
const canWrite = options.get('readonly') !== '1'
let historyReads = 0
const exportsRequested: Record<string, string>[] = []
const replacements: unknown[] = []
const versionNames: string[] = []
const restores: string[] = []
const versions = options.get('history') === 'empty' ? [] : [
  version(3, 'agent', 'before: delete rows 2-4'),
  version(2, 'user', 'named: before the Q4 re-forecast'),
  version(1, 'user', 'import: q3-forecast.xlsx'),
]
const refuseWrite = () => Response.json({
  error: { code: 'VERSION_UNAVAILABLE', message: 'The version could not be written' },
}, { status: 503 })

const bootstrap = {
  batches: [],
  engineVersion: '0.8.3',
  headSeq: 0,
  pageId: PAGE_ID,
  revision: 1,
  sheets: [{ color: null, hidden: false, index: 0, name: 'Sheet1' }],
  snapshot: { bytes: snapshot, seq: 0 },
  title: 'Q3 Forecast',
  viewer: {
    actor: { color: '#2563eb', displayName: 'Taylor', id: USER_ID, type: 'user' as const },
    canWrite,
  },
}

// A filter on column C ("Owner"), so the funnel buttons and the chips bar are
// on screen for the screenshot rather than behind a server round trip.
let filterModel: SpreadsheetFilterModel | null = options.get('unfiltered') === '1' ? null : {
  appliedAtSeq: '0',
  columns: { 3: { blanks: false, kind: 'values' as const, values: ['Dana'] } },
  hiddenRows: [],
  range: { c0: 1, c1: 3, r0: 1, r1: 5 },
}

window.localStorage.setItem('nessie.admin.token', 'spreadsheet-shell-e2e')
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    window.location.origin,
  )
  // The wasm and the `.icalc` are real assets served by this same origin.
  if (!url.pathname.startsWith('/api/')) return realFetch(input as RequestInfo, init)
  if (url.pathname === '/api/auth/me') return Response.json({ data: me })
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  if (url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet`) {
    return Response.json({ data: bootstrap })
  }
  if (method === 'POST' && url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet/replace`) {
    const body = input instanceof Request ? await input.json() : JSON.parse(String(init?.body))
    replacements.push(body)
    if (!canWrite) return new Response(null, { status: 403 })
    // The projection returned by replaceInSpreadsheet. No real writes or
    // journal replay occur in this shell, so verify each posted target.
    const cell = { sheet: 0, sheetName: 'Sheet1' }
    if (body.query === 'Synthetic import record' && body.replacement === 'Reviewed' && body.all === true
      && body.scope === 'sheet' && body.sheet === 0 && !body.inFormulas) {
      // large-bootstrap.mjs supplies 250 matching rows. Only the first
      // 200 make it into the batch, and no formula was refused.
      return Response.json({ data: { applied: 200, refused: [], truncated: true } })
    }
    if (body.query === 'th' && body.replacement === 'th Coast' && !body.inFormulas
      && body.scope === 'range' && body.sheet === 0 && body.selection?.c0 === 1 && body.selection.c1 === 1
      && body.selection.r0 === 3 && body.selection.r1 === 3 && body.all === false) {
      return Response.json({ data: {
        applied: 1, refused: [], truncated: false,
        replaced: [{ ...cell, row: 3, column: 1, a1: 'A3', text: 'South', before: 'South', after: 'South Coast' }],
      } })
    }
    if (body.query === 'North' && body.replacement === 'Northern' && !body.inFormulas) {
      return Response.json({ data: {
        applied: 1, refused: [], truncated: false,
        replaced: [{ ...cell, row: 2, column: 1, a1: 'A2', text: 'North', before: 'North', after: 'Northern' }],
      } })
    }
    if (body.query === 'SUM' && body.replacement === 'SUM(((' && body.inFormulas) {
      return Response.json({ data: {
        applied: 0, replaced: [], truncated: false, batch: null,
        refused: [{ ...cell, row: 6, column: 2, a1: 'B6', text: '=SUM(B2:B5)', after: '=SUM((((B2:B5)',
          reason: 'the replacement does not parse as a formula' }],
      } })
    }
    return new Response(null, { status: 400 })
  }
  if (url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet/export`) {
    const params = Object.fromEntries(url.searchParams)
    exportsRequested.push(params)
    if (options.get('download') === 'retry' && (params.format === 'xlsx'
      || exportsRequested.filter((request) => request.format === 'csv').length === 1)) {
      return new Response(null, { status: 503 })
    }
    if (params.format === 'csv' && params.sheet === '0') {
      return new Response('Owner\r\nDana\r\n', { headers: { 'content-type': 'text/csv' } })
    }
    return new Response(null, { status: 404 })
  }
  if (url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet/layout`) {
    return Response.json({ data: {
      headSeq: 0, canWrite, canUndo: false, canRedo: false, sheets: bootstrap.sheets, sheet: 0,
      // The saved filter stops at row 5, but the workbook also has a total in B6.
      extent: { rows: 6, columns: 3 }, frozen: { rows: 0, columns: 0 },
      defaultSize: { row: 22, column: 80 }, defaultFontSize: 11, rowSizes: [], columnSizes: [],
    } })
  }
  if (url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet/filters/0`) {
    if (method === 'PUT') {
      const body = input instanceof Request ? await input.json() : JSON.parse(String(init?.body))
      filterModel = SpreadsheetFilterModelSchema.parse(body)
    }
    if (method === 'DELETE') filterModel = null
    return Response.json({ data: { filter: filterModel, sheet: 0 } })
  }
  if (url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/versions`) {
    historyReads += 1
    if (options.get('history') === 'retry' && historyReads === 1) {
      return Response.json({ error: { code: 'UNAVAILABLE', message: 'History unavailable' } }, { status: 503 })
    }
    return Response.json({ data: versions })
  }
  if (method === 'POST' && url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/spreadsheet/versions`) {
    const body = input instanceof Request ? await input.json() : JSON.parse(String(init?.body))
    if (!canWrite || typeof body.changeComment !== 'string' || !body.changeComment || body.changeComment.length > 500) {
      return new Response(null, { status: 400 })
    }
    versionNames.push(body.changeComment)
    if (options.get('writes') === 'retry' && versionNames.length === 1) return refuseWrite()
    const saved = version((versions[0]?.versionNumber ?? 0) + 1, 'user', `named: ${body.changeComment}`)
    versions.unshift(saved)
    return Response.json({ data: { seq: 0, versionId: saved.id } }, { status: 201 })
  }
  if (method === 'POST' && url.pathname.endsWith('/restore')) {
    const target = versions.find((item) => url.pathname === `/api/v1/knowledge/pages/${PAGE_ID}/versions/${item.id}/restore`)
    if (!canWrite || !target) return new Response(null, { status: 404 })
    const first = !restores.includes(target.id)
    restores.push(target.id)
    if (options.get('writes') === 'retry' && first) return refuseWrite()
    return Response.json({ data: page })
  }
  return Response.json({ data: null })
}

// The driver the e2e run selects a range through. IronCalc's own
// `.ic-worksheet-cell-outline` covers the canvas, so a Playwright click on a
// cell needs raw coordinates, and only the model knows the column widths. This
// is fixture-only: the pane exposes `onSession` for Phase 3b's live lane, and
// this is that same seam used to drive a test.
declare global {
  interface Window {
    __spreadsheetShell?: {
      cellPoint: (row: number, column: number) => { x: number; y: number }
      exportsRequested: Record<string, string>[]
      replacements: unknown[]
      restores: string[]
      selection: () => number[]
      versionNames: string[]
    }
  }
}

const publishDriver = (session: WorkbookSession | null): void => {
  if (!session) {
    delete window.__spreadsheetShell
    return
  }
  window.__spreadsheetShell = {
    exportsRequested,
    replacements,
    restores,
    versionNames,
    cellPoint: (row, column) => {
      const container = document.querySelector('.ic-worksheet-sheet-container')
      const frame = container?.getBoundingClientRect() ?? { left: 0, top: 0 }
      const rect = cellRect(session.model, session.model.getSelectedView().sheet, row, column)
      return {
        x: frame.left + rect.left + rect.width / 2,
        y: frame.top + rect.top + rect.height / 2,
      }
    },
    selection: () => Array.from(session.model.getSelectedView().range),
  }
}

const Fixture = () => {
  // The gate the lazy-load proof needs: nothing IronCalc is fetched until it is
  // pressed, which is what `KnowledgeDocumentPane` does on a page open.
  const [open, setOpen] = useState(options.get('open') === '1')

  if (!open) {
    return (
      <div className="flex h-screen items-center justify-center bg-[color:var(--main)]">
        <button
          className="admin-button admin-button-primary"
          data-testid="open-spreadsheet"
          onClick={() => setOpen(true)}
          type="button"
        >
          Open spreadsheet
        </button>
      </div>
    )
  }

  return (
    <div className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
      <Suspense
        fallback={<p data-testid="spreadsheet-chunk-loading">Opening Q3 Forecast…</p>}
      >
        <SpreadsheetPane
          canWrite={canWrite}
          onSession={publishDriver}
          page={page}
          // The pre-destructive snapshot an agent's delete would have taken.
          // Phase 3b feeds this from the live lane's batch summary; here it is
          // supplied directly so the notice and its Restore are on screen.
          versionNotice={options.get('history') === 'empty' ? null : {
            action: 'delete rows 2-4',
            actorName: 'Forecast Assistant',
            versionId: '00000000-0000-4000-8000-000000000103',
            versionNumber: 3,
          }}
        />
      </Suspense>
    </div>
  )
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Spreadsheet shell fixture root is missing.')
await initializeLocalization()
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider>
        <ApiClientProvider>
          <MemoryRouter><Fixture /></MemoryRouter>
        </ApiClientProvider>
      </AuthSessionProvider>
    </QueryClientProvider>
  </StrictMode>,
)
