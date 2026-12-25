// Every wire fixture the native tables tests read is one the API can answer: each is parsed with
// the schema it claims to be. The shapes are the ones the schema tests under
// packages/schemas/src/__tests__ hold, so a fixture never drifts from the contract.
//
//   node --import tsx mobile/test/tables-native/fixtures.check.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  TableBinResponseSchema, TableDetailResponseSchema, TableHistoryResponseSchema, TableImportProposalSchema,
  TableImportSchema, TableListResponseSchema, TableQueryDraftResponseSchema, TableQueryResultSchema,
  TableRefusalSchema, TableTypeChangePreviewSchema, TableWriteRowsResultSchema,
} from '../../../packages/schemas/src/team-data.js'

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url))
const read = name => JSON.parse(readFileSync(join(fixtures, `${name}.json`), 'utf8'))

const one = {
  'table-detail': TableDetailResponseSchema, 'table-full': TableDetailResponseSchema,
  'table-list-none': TableListResponseSchema, 'table-list-ready': TableListResponseSchema, 'table-bin': TableBinResponseSchema,
  'records-result': TableQueryResultSchema, 'aggregate-result': TableQueryResultSchema,
  'write-conflict': TableWriteRowsResultSchema, 'write-refused': TableWriteRowsResultSchema,
  'write-deleted': TableWriteRowsResultSchema, 'history': TableHistoryResponseSchema,
  'import-proposal': TableImportProposalSchema, 'import-failed': TableImportSchema,
  'type-change-preview': TableTypeChangePreviewSchema,
}
for (const [name, schema] of Object.entries(one)) {
  const parsed = schema.safeParse(read(name))
  assert.ok(parsed.success, `${name}.json: ${parsed.success ? '' : parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`)
  console.log(`ok ${name}.json`)
}
for (const draft of read('query-drafts')) assert.ok(TableQueryDraftResponseSchema.safeParse(draft).success, 'a query draft')
for (const refusal of read('refusals')) assert.ok(TableRefusalSchema.safeParse(refusal).success, 'a refusal')
console.log(`ok query-drafts.json (${read('query-drafts').length}) and refusals.json (${read('refusals').length})`)

// The shapes the audit found broken: what the old screens guessed is not what the API answers.
const detail = read('table-detail')
assert.equal(detail.table.name, 'Venues', 'the name is under `table`')
assert.equal(detail.columns.length, 5, 'the columns are beside the table')
assert.equal(Object.hasOwn(detail, 'name'), false, 'the name is not at the top level')
const row = read('records-result').rows[0]
assert.deepEqual(Object.keys(row).sort(), ['id', 'values', 'version'], 'a row is id, version and values')
assert.equal(Object.hasOwn(row, 'cells'), false, 'a row has no `cells`')
assert.deepEqual(Object.keys(read('table-bin')).sort(), ['deletedTables', 'tables'], 'the bin answers deletedTables and tables')
