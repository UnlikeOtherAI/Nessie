import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TABLE_TOOL_IDS, TABLE_TOOL_INPUT_SCHEMAS, TableAlterToolInputSchema, TableCardMessageMetadataSchema,
  TableCreateToolInputSchema, TableViewSaveToolInputSchema, isTableToolId, readTableCardRef,
} from '../team-data.js'

const TABLE = '0f8fad5b-d9cb-469f-a165-70867728950e'
const VIEW = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const PROJECT = '16fd2706-8baf-433b-82eb-8c7fada847da'

describe('the table card', () => {
  it('points at a table, a view of it, and the project it is limited to', () => {
    const metadata = { tableRef: { tableId: TABLE, viewId: VIEW, projectId: PROJECT } }
    assert.deepEqual(TableCardMessageMetadataSchema.parse(metadata), metadata)
    assert.deepEqual(readTableCardRef(metadata), metadata.tableRef)
    assert.deepEqual(readTableCardRef({ tableRef: { tableId: TABLE } }), { tableId: TABLE })
  })

  it('carries nothing but the pointer', () => {
    assert.equal(TableCardMessageMetadataSchema.safeParse({ tableRef: { tableId: TABLE }, name: 'Hospody' }).success,
      false)
    assert.equal(readTableCardRef({ tableRef: { tableId: TABLE, rowCount: 3 } }), null)
    assert.equal(readTableCardRef({ tableRef: { tableId: 'not-an-id' } }), null)
    assert.equal(readTableCardRef(null), null)
  })
})

describe('the table tools’ arguments', () => {
  it('names a shape for every tool', () => {
    assert.deepEqual(Object.keys(TABLE_TOOL_INPUT_SCHEMAS).sort(), [...TABLE_TOOL_IDS].sort())
    assert.equal(isTableToolId('table_query'), true)
    assert.equal(isTableToolId('sheet_describe'), false)
  })

  it('creates a table from a name, what a row is, and its columns', () => {
    const create = TableCreateToolInputSchema.parse({ name: 'Hospody', description: 'Jedna hospoda na řádek.',
      columns: [{ name: 'Město', kind: 'text' }] })
    assert.equal(create.name, 'Hospody')
    assert.equal(TableCreateToolInputSchema.safeParse({ name: 'Hospody', key: 'hospody' }).success, false,
      'the key is made from the name')
  })

  it('takes one structural change a call, and none that changes who can see a table', () => {
    assert.equal(TableAlterToolInputSchema.parse({ table: 'hospody', action: 'add_column',
      column: { name: 'Ověřeno', kind: 'boolean' } }).action, 'add_column')
    assert.equal(TableAlterToolInputSchema.parse({ table: 'hospody', action: 'update_column', column: 'mesto',
      kind: 'enum', options: { choices: [{ code: 'praha', label: 'Praha' }] } }).action, 'update_column')
    assert.equal(TableAlterToolInputSchema.safeParse({ table: 'hospody', action: 'update_table',
      projectId: null }).success, false)
    assert.equal(TableAlterToolInputSchema.safeParse({ table: 'hospody', action: 'drop_everything' }).success, false)
  })

  it('saves a view of a table, or replaces one', () => {
    const query = { version: '0', mode: 'records', from: 'hospody', take: 50 }
    assert.equal(TableViewSaveToolInputSchema.parse({ table: 'hospody', name: 'Velké', query, viewId: VIEW }).viewId,
      VIEW)
    assert.equal(TableViewSaveToolInputSchema.safeParse({ table: 'hospody', name: ' ', query }).success, false)
  })
})
