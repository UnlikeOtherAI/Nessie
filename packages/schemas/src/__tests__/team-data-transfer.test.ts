import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TableExportRequestSchema,
  TableImportFileRequestSchema,
  TableImportProposalSchema,
  TableImportSchema,
  TableImportSourceRequestSchema,
  TableImportStartRequestSchema,
  TableImportToolInputSchema,
  TeamDataImportJobPayloadSchema,
} from '../team-data.js'

// Import and export on the wire: a preview stores nothing, a start carries the
// source again, and an import reports its progress.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import", "Export"

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const source = { attachmentId: ID }

describe('import and export shapes', () => {
  it('reads an upload or a document, with a sheet for a workbook', () => {
    assert.ok(TableImportSourceRequestSchema.parse(source))
    assert.ok(TableImportSourceRequestSchema.parse({ pageId: ID, sheet: 'Venues' }))
    assert.equal(TableImportSourceRequestSchema.safeParse({ attachmentId: ID, pageId: ID }).success, false)
    assert.equal(TableImportSourceRequestSchema.safeParse({}).success, false)
  })

  it('says whether the first row is the headings, on the request and not on the tool\'s file', () => {
    assert.equal(TableImportSourceRequestSchema.parse({ ...source, firstRowIsHeadings: false })
      .firstRowIsHeadings, false)
    assert.equal(TableImportSourceRequestSchema.safeParse({ ...source, firstRowIsHeadings: 'no' }).success, false)
    assert.ok(TableImportFileRequestSchema.parse({ pageId: ID, sheet: 'Venues' }))
    assert.equal(TableImportFileRequestSchema.safeParse({ ...source, firstRowIsHeadings: false }).success, false,
      'the tool takes it beside its source, once')
    assert.equal(TableImportToolInputSchema.parse({ source, firstRowIsHeadings: false }).firstRowIsHeadings, false)
  })

  it('answers a preview with columns, reasons, samples and the row count', () => {
    const proposal = TableImportProposalSchema.parse({
      source: { kind: 'attachment', id: ID, name: 'venues.xlsx', format: 'xlsx' },
      sheets: ['Venues', 'Notes'], sheet: 'Venues',
      columns: [{ source: 0, heading: 'Seats', name: 'Seats', key: 'seats', kind: 'integer', options: {},
        reason: 'every_value_integer', samples: ['120', '80', '300'] }],
      rowCount: 3, firstRowIsHeadings: true,
    })
    assert.equal(proposal.columns[0]!.reason, 'every_value_integer')
    assert.equal(TableImportProposalSchema.safeParse({ ...proposal, stage: 'staged' }).success, false)
  })

  it('starts into a new table with new columns, or into an existing one by key, never both', () => {
    const column = { source: 0, heading: 'Name', column: { name: 'Name', kind: 'text' } }
    const into = { source: 1, heading: 'Seats', into: 'seats' }
    assert.ok(TableImportStartRequestSchema.parse({ source, mapping: [column], name: 'Venues' }))
    assert.ok(TableImportStartRequestSchema.parse({ source, mapping: [column, into], intoTable: 'venues' }))
    assert.ok(TableImportStartRequestSchema.parse({ source, mapping: [into], intoTable: ID }))
    assert.equal(TableImportStartRequestSchema.safeParse({ source, mapping: [column] }).success, false)
    assert.equal(TableImportStartRequestSchema.safeParse({ source, mapping: [column], name: 'V', intoTable: 'v' })
      .success, false)
    assert.equal(TableImportStartRequestSchema.safeParse({ source, mapping: [into], name: 'Venues' }).success, false,
      'a new table has no columns to fill by key')
    assert.equal(TableImportStartRequestSchema.safeParse({ source, mapping: [], name: 'Venues' }).success, false)
    assert.equal(TableImportStartRequestSchema.safeParse({ source, mapping: [{ ...into, into: 'id' }],
      intoTable: 'venues' }).success, false, 'a reserved key is never a column')
  })

  it('reports an import with its skipped rows and why it stopped', () => {
    const view = TableImportSchema.parse({
      id: ID, state: 'failed', tableId: ID,
      source: { kind: 'page', id: ID, name: 'Venues', format: 'xlsx', sheet: 'Venues', firstRowIsHeadings: true },
      rowsTotal: 10, rowsDone: 4, rowsSkipped: 1,
      skipped: [{ row: 3, column: 'seats', value: 'many', reason: 'invalid_value' }],
      failure: { code: 'limit_rows', path: '', message: 'A table holds at most 5 rows.' },
      createdAt: '2026-11-17T09:00:00Z', updatedAt: '2026-11-17T09:00:01Z',
    })
    assert.equal(view.skipped[0]!.reason, 'invalid_value')
    assert.equal(TableImportSchema.safeParse({ ...view, state: 'staged' }).success, false)
  })

  it('queues the job with ids only, and exports a table or a query', () => {
    assert.ok(TeamDataImportJobPayloadSchema.parse({ organizationId: ID, teamId: ID, importId: ID,
      actor: { kind: 'user', userId: 'u1' } }))
    assert.ok(TeamDataImportJobPayloadSchema.parse({ organizationId: ID, teamId: ID, importId: ID,
      actor: { kind: 'agent', agentId: 'a1', runId: ID, roomProjectId: null } }))
    assert.equal(TeamDataImportJobPayloadSchema.safeParse({ organizationId: ID, teamId: ID, importId: ID })
      .success, false)
    assert.equal(TeamDataImportJobPayloadSchema.safeParse({ organizationId: ID, teamId: ID, importId: ID,
      actor: { kind: 'system' } }).success, false, 'an import is a person\'s or an agent\'s')
    assert.ok(TableExportRequestSchema.parse({ format: 'csv' }))
    assert.equal(TableExportRequestSchema.safeParse({ format: 'pdf' }).success, false)
  })
})
