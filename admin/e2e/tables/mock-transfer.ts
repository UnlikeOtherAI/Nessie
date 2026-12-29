import { KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema, TableImportSourceRequestSchema } from '@nessie/schemas'
import type {
  TableColumn, TableDetailResponse, TableHistoryEntry, TableImport, TableImportProposal, TableImportStartRequest,
  TableListItem,
} from '@nessie/schemas'
import { ASHA, COLUMNS, item, MIRO, ORG, PROJECT, SCOUT, TABLE_ID, TEAM, USER } from './mock-data'

// The import, export, history and card half of the Tables fixture: an upload,
// the preview in each of its answers, an import that runs a little further
// each time it is read, an export file, a history with every kind of entry,
// and the tables the conversation card points at.

/** What the fixture's import, export and history meet (see fixture.tsx). */
export type TransferFixtureSwitches = {
  /** `ok`: a CSV; `workbook`: an Excel file with two sheets; the rest are the preview's refusals. */
  file: 'ok' | 'workbook' | 'unsupported' | 'unreadable' | 'tooMany'
  /** `done`: every row in; `skipped`: 22 rows left out; `failed`: the import stops part way. */
  run: 'done' | 'skipped' | 'failed'
  /** The team's first import: the database is still being made for the first two starts. */
  firstImport: boolean
  /** An existing import into Venues, optionally unavailable on the first read. */
  resume: 'off' | 'done' | 'retry'
  previewRetry: 'off' | 'first' | 'sheet'
  /** `full`: the History drawer's own entries; `off`: the question half's one-line history. */
  history: 'off' | 'full' | 'retry'
}

type Json = Record<string, unknown> | unknown[]
type Answer = { ok: unknown } | { refuse: { status: number; code: string; details?: Json } }

const UPLOAD = '7f000000-0000-4000-8000-000000000001'
export const IMPORT = '7f000000-0000-4000-8000-000000000002'
export const HIDDEN_TABLE = '7b000000-0000-4000-8000-0000000000ff'
const ROWS = 4_340
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const access = {
  organizationId: ORG, projectId: PROJECT.events, teamId: TEAM, visibility: 'project', sensitivityTier: 'normal',
  createdBy: USER, deletedAt: null, createdAt: at(60), updatedAt: at(30), metadata: {},
  visibilityReason: 'Project readers', policyChainTrace: [],
}
const space = KnowledgeSpaceResponseSchema.parse({
  ...access, id: '7f000000-0000-4000-8000-000000000003', sourceRef: 'fixture:events', name: 'Event planning',
  description: null, canWrite: true, canManageAccess: false, writeRestricted: false,
  memberAgentIds: [], memberUserIds: [], ownerAgentId: null,
})
const pageId = '7f000000-0000-4000-8000-000000000004'
const venueFile = KnowledgePageSummarySchema.parse({
  ...access, id: pageId, sourceRef: 'fixture:venues', title: 'Venue list.csv', mime: 'text/csv',
  spaceId: space.id, kind: 'file', status: 'draft', position: 0, parentPageId: null, labels: [], taskId: null,
  summary: null, revision: 1, childPageIds: [], publishedVersion: null, publishedVersionId: null,
  latestVersion: {
    id: '7f000000-0000-4000-8000-000000000005', pageId, versionNumber: 1, attachmentId: UPLOAD,
    body: null, bodyRef: null, sourceContentHash: null, authorType: 'user', authorId: USER,
    changeComment: null, createdAt: access.updatedAt,
  },
})

/** The preview: read with the first row as the headings, or, with the switch off, as data. */
type PreviewRequest = { sheet?: string; firstRowIsHeadings?: boolean; pageId?: string }
const proposal = (switches: TransferFixtureSwitches, request: PreviewRequest): TableImportProposal => {
  const read = readProposal(switches, request)
  if (request.firstRowIsHeadings !== false) return read
  return { ...read, firstRowIsHeadings: false, rowCount: read.rowCount + 1, columns: read.columns.map((column) => ({
    ...column, heading: '', name: `Column ${column.source + 1}`, key: `column_${column.source + 1}`,
    samples: [column.heading, ...column.samples].slice(0, 3) })) }
}

const readProposal = (switches: TransferFixtureSwitches, { sheet, pageId }: PreviewRequest): TableImportProposal => {
  const workbook = !pageId && switches.file === 'workbook'
  return {
    source: pageId ? { kind: 'page', id: pageId, name: venueFile.title, format: 'csv' }
      : { kind: 'attachment', id: UPLOAD, name: workbook ? 'Venues master.xlsx' : 'Venues master.csv',
        format: workbook ? 'xlsx' : 'csv' },
    sheets: workbook ? ['Venues', 'Notes'] : [], sheet: workbook ? sheet ?? 'Venues' : null, rowCount: ROWS,
    firstRowIsHeadings: true,
    columns: [
      { source: 0, heading: 'Venue', name: 'Venue', key: 'venue', kind: 'text', options: { format: 'plain' },
        reason: 'text', samples: ['The Copper Kettle', 'Gull & Anchor', 'Saltwick Hall'] },
      { source: 1, heading: 'Town', name: 'Town', key: 'town', kind: 'enum',
        options: { choices: ['Hollowmere', 'Saltwick', 'Brackenford', 'Quayside', 'Tarnby', 'Wrenfield']
          .map((label) => ({ code: label.toLowerCase(), label })) },
        reason: 'few_repeating_values', samples: ['Hollowmere', 'Saltwick', 'Hollowmere'] },
      { source: 2, heading: 'Seats', name: 'Seats', key: 'seats', kind: 'integer', options: {},
        reason: 'every_value_integer', samples: ['40', '120', '64'] },
      { source: 3, heading: 'Opened', name: 'Opened', key: 'opened', kind: 'date', options: {},
        reason: 'every_value_date', samples: ['2019-04-02', '2021-09-14', '2008-01-30'] },
      { source: 4, heading: 'Email', name: 'Email', key: 'email', kind: 'text', options: { format: 'email' },
        reason: 'every_value_email', samples: ['hello@copperkettle.test', 'bookings@gull.test', 'hall@saltwick.test'] },
      { source: 5, heading: 'Notes', name: 'Notes', key: 'notes', kind: 'text', options: { format: 'plain' },
        reason: 'text', samples: ['Back room seats 30', '', 'Closed Mondays'] },
    ],
  }
}

/** Rows left out, named by column key as the server names them: two values of the wrong form and one too long. */
const SKIPPED = [
  { column: 'capacity', value: 'about 40', reason: 'invalid_value' as const },
  { column: 'email', value: 'bookings at gull', reason: 'invalid_value' as const },
  { column: 'name', value: 'The Copper Kettle '.repeat(20).trim(), reason: 'limit_cell_text' as const },
]
const skippedRows = (count: number) => Array.from({ length: count }, (_, index) => ({
  row: 14 + index * 37, ...SKIPPED[index % SKIPPED.length]!,
}))

/** Fax, removed by Scout yesterday, still in Recently deleted. */
const FAX = { ...COLUMNS[3]!, id: '7e000000-0000-4000-8000-0000000000fa', key: 'fax', name: 'Fax',
  options: { format: 'phone' }, position: 9, removedAt: at(60 * 26), removedBy: SCOUT.actor } as TableColumn

export const DELETED_VENUE_IDS = Array.from({ length: 14 }, (_, index) => `deleted-venue-${index + 1}`)

const history = (detail: TableDetailResponse): TableHistoryEntry[] => {
  const id = (key: string) => COLUMNS.find((column) => column.key === key)?.id ?? COLUMNS[0]!.id
  const base = { runId: null, tableId: detail.table.id, restorable: false }
  return [
    { ...base, seq: 60, at: at(20), actor: ASHA, kind: 'rows.update', rowCount: 1,
      detail: { rowIds: ['r-1'], cells: [{ rowId: 'r-1', columnId: id('category'), before: 'food', after: 'drink' }] } },
    { ...base, seq: 59, at: at(80), actor: SCOUT, kind: 'rows.update', rowCount: 120,
      detail: { rowIds: Array.from({ length: 120 }, (_, index) => `r-${index + 1}`),
        cells: [{ rowId: 'r-2', columnId: id('researched'), before: false, after: true }] } },
    { ...base, seq: 58, at: at(200), actor: SCOUT, kind: 'rows.delete', rowCount: 14, restorable: true,
      detail: { rowIds: DELETED_VENUE_IDS } },
    { ...base, seq: 57, at: at(60 * 26), actor: SCOUT, kind: 'column.remove', rowCount: 0, restorable: true,
      detail: { columnId: '7e000000-0000-4000-8000-0000000000fa' } },
    { ...base, seq: 56, at: at(60 * 50), actor: MIRO, kind: 'import', rowCount: 4_318,
      detail: { importId: IMPORT } },
  ]
}

export const installTransferApi = (
  switches: TransferFixtureSwitches,
  addTable: (table: TableListItem) => void,
) => {
  let starts = 0
  let reads = 0
  let started: { into: boolean; name: string; firstRowIsHeadings: boolean } | null = null
  let restoredColumns = 0
  const historyReads: string[] = []
  const progressReads: string[] = []
  const previewBodies: unknown[] = []
  const exports: unknown[] = []
  const startBodies: unknown[] = []

  const progress = (): TableImport => {
    reads += 1
    const resumed = !started && switches.resume !== 'off'
    const done = resumed ? ROWS : Math.min(ROWS, reads * 1_500)
    const failed = switches.run === 'failed' && done >= 3_000
    const finished = done >= ROWS || failed
    const skipped = switches.run === 'skipped' && finished ? 22 : 0
    return {
      id: IMPORT, state: failed ? 'failed' : finished ? 'done' : 'running',
      tableId: resumed || started?.into ? TABLE_ID.venues : TABLE_ID.created,
      source: { kind: 'attachment', id: UPLOAD, name: 'Venues master.csv', format: 'csv', sheet: null,
        firstRowIsHeadings: started?.firstRowIsHeadings ?? true },
      rowsTotal: ROWS, rowsDone: failed ? 3_000 : done, rowsSkipped: skipped, skipped: skippedRows(skipped),
      failure: failed ? { code: 'unreadable_file', path: '', message: 'Refused by the Tables fixture' } : null,
      createdAt: at(1), updatedAt: at(0),
    } as TableImport
  }

  /** The answer for an import, export, upload or history request, or null when it is another half's. */
  const answer = (
    method: string, path: string, body: unknown, detailOf: (tableId: string) => TableDetailResponse | null,
    search: string,
  ): Answer | null => {
    if (switches.previewRetry !== 'off' && method === 'GET') {
      if (path === '/api/v1/knowledge/spaces') return { ok: [space] }
      if (path === `/api/v1/knowledge/spaces/${space.id}/page-summaries`) return { ok: [venueFile] }
    }
    if (path === '/api/v1/knowledge/uploads' && method === 'POST') {
      return { ok: { id: UPLOAD, organizationId: ORG, kind: 'file', mime: 'text/csv', filename: 'Venues master.csv',
        sizeBytes: '48213', createdAt: at(0), hasThumbnail: false } }
    }
    if (path === '/api/v1/tables/imports/preview' && method === 'POST') {
      const source = TableImportSourceRequestSchema.parse(body)
      previewBodies.push(source)
      if ('pageId' in source ? source.pageId !== venueFile.id || source.sheet : source.attachmentId !== UPLOAD) {
        return { refuse: { status: 422, code: 'unreadable_file' } }
      }
      if ((switches.previewRetry === 'first' && previewBodies.length === 1)
        || (switches.previewRetry === 'sheet' && source.sheet && previewBodies.length === 2)) {
        return { refuse: { status: 500, code: 'internal_error' } }
      }
      if (switches.file === 'unsupported') return { refuse: { status: 422, code: 'unsupported_file' } }
      if (switches.file === 'unreadable') return { refuse: { status: 422, code: 'unreadable_file' } }
      if (switches.file === 'tooMany') {
        return { refuse: { status: 422, code: 'import_too_many_rows', details: { count: 310_000 } } }
      }
      return { ok: proposal(switches, source) }
    }
    if (path === '/api/v1/tables/imports' && method === 'POST') {
      starts += 1
      startBodies.push(body)
      if (switches.firstImport && starts < 3) return { refuse: { status: 409, code: 'database_being_created' } }
      const request = body as TableImportStartRequest
      started = { into: Boolean(request.intoTable), name: request.name ?? '',
        firstRowIsHeadings: request.source.firstRowIsHeadings ?? true }
      if (!started.into) {
        addTable(item({ id: TABLE_ID.created, key: 'venues_master', name: started.name, rows: ROWS - 22, by: ASHA,
          minutes: 0 }))
      }
      reads = 0
      return { ok: { ...progress(), state: 'queued', rowsDone: 0 } }
    }
    if (path === `/api/v1/tables/imports/${IMPORT}` && method === 'GET') {
      progressReads.push(path + search)
      if (switches.resume === 'retry' && progressReads.length === 1) {
        return { refuse: { status: 500, code: 'internal_error' } }
      }
      return { ok: progress() }
    }
    // History names a removed column from Recently deleted.
    const venues = detailOf(TABLE_ID.venues)
    if (path === '/api/v1/tables/bin' && method === 'GET' && switches.history !== 'off' && venues) {
      const tables = [{ table: venues.table, removedColumns: [FAX], deletedRowCount: 14 }]
      return { ok: { deletedTables: [], tables } }
    }
    const match = /^\/api\/v1\/tables\/([^/]+)\/(export|history|columns\/[^/]+\/restore)$/.exec(path)
    const detail = match ? detailOf(match[1] ?? '') : null
    if (!match || !detail) return null
    if (match[2] === 'export' && method === 'POST') {
      exports.push(body)
      return { ok: 'file' }
    }
    if (match[2] === 'history' && method === 'GET' && switches.history === 'retry') {
      if (search !== '' && search !== '?cursor=before-59') return { refuse: { status: 400, code: 'invalid_query' } }
      const first = !historyReads.includes(search)
      historyReads.push(search)
      if (first) return { refuse: { status: 500, code: 'internal_error' } }
      const entries = history(detail)
      return search ? { ok: { entries: entries.slice(2) } } : { ok: { entries: entries.slice(0, 2), cursor: 'before-59' } }
    }
    if (match[2] === 'history' && method === 'GET' && switches.history === 'full') {
      return { ok: { entries: history(detail) } }
    }
    if (match[2]?.startsWith('columns/') && method === 'POST') {
      restoredColumns += 1
      return { ok: detail }
    }
    return null
  }

  return {
    answer,
    starts: () => starts,
    /** The import starts sent, oldest first: the mapping the screen built. */
    started: () => startBodies,
    restoredColumns: () => restoredColumns,
    historyReads: () => historyReads,
    progressReads: () => progressReads,
    previews: () => previewBodies,
    /** The export requests sent, oldest first, for a journey to check. */
    exports: () => exports,
  }
}
