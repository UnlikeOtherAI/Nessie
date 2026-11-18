import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import { readTableCardRef, type TableDetailResponse } from '@nessie/schemas'
import { tableCardForm } from '../src/components/features/tables/card/table-card'
import { VENUE_COLUMNS } from './support/tables-query'

// The table card a conversation shows, read for the viewer right now: the
// table, the project it is only for, or that it is gone.

const TABLE = '7b000000-0000-4000-8000-000000000001'
const VIEW = '7c000000-0000-4000-8000-000000000001'
const PROJECT = '7a000000-0000-4000-8000-0000000000a1'
const detail = (extra: Partial<TableDetailResponse['table']> = {}): TableDetailResponse => ({
  table: { id: TABLE, key: 'venues', name: 'Venues', description: '', projectId: null, rowCount: 4_340,
    columnCount: 9, schemaVersion: 1, createdAt: '2026-11-01T00:00:00Z', createdBy: 'user:a',
    updatedAt: '2026-11-01T00:00:00Z', updatedBy: 'user:a', deletedAt: null, deletedBy: null, project: null,
    updatedByDisplay: { actor: 'user:a', kind: 'user', id: 'a', name: 'Asha' }, deletedByDisplay: null, ...extra },
  columns: VENUE_COLUMNS,
  views: [{ id: VIEW, tableId: TABLE, name: 'To research', position: 1, layout: { hiddenColumns: [], widths: {}, footer: {} },
    query: { version: '0', mode: 'records', from: 'venues', take: 200 }, createdAt: '2026-11-01T00:00:00Z',
    createdBy: 'user:a', updatedAt: '2026-11-01T00:00:00Z', updatedBy: 'user:a' }],
  access: { canEdit: true, canWidenToTeam: true },
  limits: { maxTables: 200, maxColumns: 300, maxRows: 250_000, maxBytes: 1_000_000_000 },
} as TableDetailResponse)
const notAvailable = new ApiClientError('gone', 'not_available', 404)
const base = { error: null, pending: false, projects: [], projectsPending: false, deletedTableIds: new Set<string>() }

test('the pointer is read only as the server writes it', () => {
  assert.deepEqual(readTableCardRef({ tableRef: { tableId: TABLE, viewId: VIEW } }), { tableId: TABLE, viewId: VIEW })
  assert.deepEqual(readTableCardRef({ tableRef: { tableId: TABLE, projectId: PROJECT } }),
    { tableId: TABLE, projectId: PROJECT })
  assert.equal(readTableCardRef({ tableRef: { tableId: 'not-an-id' } }), null)
  assert.equal(readTableCardRef({ tableRef: { tableId: TABLE, extra: 1 } }), null)
  assert.equal(readTableCardRef(undefined), null)
})

test('a table the viewer may use: its name, rows, who can use it and the view pointed at', () => {
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE, viewId: VIEW }, detail: detail() }), {
    kind: 'table', tableId: TABLE, name: 'Venues', rowCount: 4_340, projectName: null,
    view: { id: VIEW, name: 'To research' } })
  const project = tableCardForm({ ...base, pointer: { tableId: TABLE, viewId: '7c000000-0000-4000-8000-000000000999' },
    detail: detail({ projectId: PROJECT, project: { id: PROJECT, name: 'Public sector' } }) })
  assert.equal(project.kind === 'table' && project.projectName, 'Public sector')
  // A view since deleted is simply not named.
  assert.equal(project.kind === 'table' && project.view, null)
})

test('a viewer outside a project\'s table is told which project, from the projects they may list', () => {
  const pointer = { tableId: TABLE, projectId: PROJECT }
  assert.deepEqual(tableCardForm({ ...base, pointer, detail: undefined, error: notAvailable,
    projects: [{ id: PROJECT, name: 'Public sector' }] }), { kind: 'projectOnly', projectName: 'Public sector' })
  assert.deepEqual(tableCardForm({ ...base, pointer, detail: undefined, error: notAvailable, projectsPending: true }),
    { kind: 'loading' })
  // A project the viewer cannot even list says nothing about the table existing, or being deleted.
  assert.deepEqual(tableCardForm({ ...base, pointer, detail: undefined, error: notAvailable }), { kind: 'cantOpen' })
})

test('only a deleted table says it was deleted; one the viewer cannot read says they cannot open it', () => {
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: detail({
    deletedAt: '2026-11-17T00:00:00Z', deletedBy: 'user:a' }) }), { kind: 'deleted' })
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: undefined, error: notAvailable,
    deletedTableIds: new Set([TABLE]) }), { kind: 'deleted' }, 'the viewer\'s bin lists it')
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: undefined, error: notAvailable }),
    { kind: 'cantOpen' }, 'not readable and not in the bin')
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: undefined, error: notAvailable,
    deletedTableIds: null }), { kind: 'loading' }, 'the bin is still being read')
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE, projectId: PROJECT }, detail: undefined,
    error: notAvailable, projects: [{ id: PROJECT, name: 'Public sector' }], deletedTableIds: null }),
  { kind: 'projectOnly', projectName: 'Public sector' }, 'a project the viewer may list is named at once')
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: undefined, pending: true }),
    { kind: 'loading' })
  const busy = new ApiClientError('busy', 'busy', 503)
  assert.deepEqual(tableCardForm({ ...base, pointer: { tableId: TABLE }, detail: undefined, error: busy }),
    { kind: 'failed', error: busy })
})
