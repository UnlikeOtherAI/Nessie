import assert from 'node:assert/strict'
import test from 'node:test'

import { EFFECTFUL_TOOL_CATEGORY_IDS, TABLE_TOOL_IDS, TABLE_TOOL_INPUT_SCHEMAS } from '@nessie/schemas'
import type { ZodObject, ZodRawShape } from 'zod'

import { BUILTIN_TOOL_DEFINITIONS } from '../src/index.js'
import { TABLE_TOOL_DEFINITIONS } from '../src/builtin-table-tools.js'

// The `table_*` definitions: filed under `tables`, reads marked safe, the
// plan's summaries, and parameters offered for every argument the shared
// shapes accept. docs/plans/2026-11-17-team-databases/access-and-agents.md

const READS = new Set(['table_list', 'table_describe', 'table_query', 'table_export'])

test('the nine table tools are builtins in the tables category, and only the reads are safe', () => {
  assert.deepEqual(TABLE_TOOL_DEFINITIONS.map((tool) => tool.id), [...TABLE_TOOL_IDS])
  for (const tool of TABLE_TOOL_DEFINITIONS) {
    assert.equal(tool.category, 'tables', tool.id)
    assert.equal(tool.safe, READS.has(tool.id), `${tool.id} safe`)
    assert.ok(BUILTIN_TOOL_DEFINITIONS.includes(tool), `${tool.id} is registered`)
    assert.ok(!tool.requiresExplicitGrant, `${tool.id} is held under the agent's tool policy like a spreadsheet tool`)
  }
  assert.equal(EFFECTFUL_TOOL_CATEGORY_IDS.has('tables'), false)
})

test('the summaries are the plan’s', () => {
  const summaries = Object.fromEntries(TABLE_TOOL_DEFINITIONS.map((tool) => [tool.id, tool.summary]))
  assert.deepEqual(summaries, {
    table_list: 'List the team\'s tables.',
    table_describe: 'Describe one table: its columns, types and saved views.',
    table_query: 'Filter, sort, count and group a table\'s rows.',
    table_create: 'Create a table with typed columns.',
    table_alter: 'Change a table: add, rename or remove a column, rename or delete the table.',
    table_rows_write: 'Add, change or delete rows.',
    table_import: 'Make a table from a CSV or Excel file, or add its rows to a table.',
    table_export: 'Export a table or a query\'s result as CSV or Excel.',
    table_view_save: 'Save a query as a named view of a table.',
  })
  const query = TABLE_TOOL_DEFINITIONS.find((tool) => tool.id === 'table_query')
  assert.match(query?.description ?? '', /You get at most 200 rows and 5,000 cells a call\./u)
})

test('every argument a shared shape accepts is offered as a parameter', () => {
  for (const tool of TABLE_TOOL_DEFINITIONS) {
    const declared = TABLE_TOOL_INPUT_SCHEMAS[tool.id as keyof typeof TABLE_TOOL_INPUT_SCHEMAS]
    // An import's shape carries refinements around its object.
    let schema: { _def: Record<string, unknown> } = declared as unknown as { _def: Record<string, unknown> }
    while ('schema' in schema._def) schema = schema._def.schema as typeof schema
    const options = 'options' in schema._def
      ? (schema._def.options as ZodObject<ZodRawShape>[]) : [schema as unknown as ZodObject<ZodRawShape>]
    const offered = new Set(Object.keys(tool.parameters.properties))
    for (const option of options) {
      for (const key of Object.keys(option.shape)) assert.ok(offered.has(key), `${tool.id} offers ${key}`)
    }
  }
})
