import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TABLE_QUERY_DOCUMENT_SCHEMA, type ModelMessage } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { TableCatalog } from '@nessie/team-data'

import { draftTableQuery, TABLES_QUERY_DRAFT_INSTRUCTIONS } from '../src/services/tables/query-draft.js'

// The plain-language draft with a fake model: the instructions as the plan
// writes them, the columns and the other tables but no rows, one repair round
// with the validator's refusals, and its three outcomes.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Plain language"

const at = '2026-11-17T09:00:00.000Z'
const tableOf = (key: string, columns: TableCatalog['columns']): TableCatalog => ({
  table: { id: randomUUID(), key, name: key, description: `One row per ${key}.`, projectId: null, rowCount: 3,
    columnCount: columns.length, schemaVersion: 1, createdAt: at, createdBy: 'system', updatedAt: at,
    updatedBy: 'system', deletedAt: null, deletedBy: null, physical: `t_${key}` },
  columns,
})
const column = (key: string, kind: 'text' | 'enum', position: number, options: object): TableCatalog['columns'][0] =>
  ({ id: randomUUID(), key, name: key, description: '', kind, options, required: false, unique: false, position,
    physical: `c_${key}` }) as TableCatalog['columns'][0]

const venues = tableOf('venues', [
  column('city', 'text', 1, { format: 'plain' }),
  column('stage', 'enum', 2, { choices: [{ code: 'won', label: 'Won' }] }),
])
const blocked = tableOf('blocked', [column('city', 'text', 1, { format: 'plain' })])
const actor = { actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
  tenant: { organizationId: randomUUID(), teamId: randomUUID() },
  actionContext: { requestId: randomUUID() } } as AuthorizedActionContext

const records = (where: object) => ({ version: '0', mode: 'records', from: 'venues', take: 200, where })

const fake = (answers: unknown[]) => {
  const calls: ModelMessage[][] = []
  return {
    calls,
    client: { chatJson: async <T>(messages: ModelMessage[]): Promise<T> => {
      calls.push(messages.map((message) => ({ ...message })))
      const next = answers.shift()
      if (next instanceof Error) throw next
      return next as T
    } },
  }
}

const draft = (client: ReturnType<typeof fake>['client'] | null, text = 'pubs in brno not on the blocked list') =>
  draftTableQuery({ modelClient: client, actor, teamId: actor.tenant.teamId!, text, catalog: venues,
    otherTables: [blocked] })

test('the instructions are the plan’s, tagged, and the model sees columns and other tables but no rows', async () => {
  assert.ok(TABLES_QUERY_DRAFT_INSTRUCTIONS.startsWith('[nessie.tables_query_draft.v1]\n'))
  assert.ok(TABLES_QUERY_DRAFT_INSTRUCTIONS.includes('Never write a date you worked out yourself.'))
  const model = fake([{ query: records({ kind: 'predicate', field: 'city', op: 'notInTable', table: 'blocked',
    column: 'city', caseInsensitive: true }) }])
  const answer = await draft(model.client)
  assert.equal(answer.state, 'drafted')
  const [system, user] = model.calls[0]!
  assert.equal(system!.content, TABLES_QUERY_DRAFT_INSTRUCTIONS)
  const given = JSON.parse(user!.content) as { table: { key: string; columns: Array<Record<string, unknown>> };
    otherTables: Array<{ key: string }>; queryDocument: unknown; request: string }
  assert.deepEqual(given.queryDocument, JSON.parse(JSON.stringify(TABLE_QUERY_DOCUMENT_SCHEMA)),
    'the model is given the query document’s grammar, as table_query is')
  assert.equal(given.table.key, 'venues')
  assert.deepEqual(given.table.columns.map((entry) => entry.key), ['city', 'stage'])
  assert.deepEqual(given.table.columns[1]!.choices, [{ code: 'won', label: 'Won' }])
  assert.deepEqual(given.otherTables.map((entry) => entry.key), ['blocked'])
  assert.equal(given.request, 'pubs in brno not on the blocked list')
  assert.ok(!user!.content.includes('c_city') && !user!.content.includes('t_venues'), 'no physical name')
})

test('an invalid answer is sent back once with its refusals, and a repaired one is drafted', async () => {
  const model = fake([
    { query: records({ kind: 'predicate', field: 'town', op: 'eq', value: 'Brno' }) },
    { query: records({ kind: 'predicate', field: 'city', op: 'eq', value: 'Brno', caseInsensitive: true }) },
  ])
  const answer = await draft(model.client)
  assert.equal(answer.state, 'drafted')
  assert.equal(model.calls.length, 2)
  const repair = model.calls[1]!
  assert.equal(repair.length, 4)
  assert.equal(repair[2]!.role, 'assistant')
  const sentBack = JSON.parse(repair[3]!.content) as { refusals: Array<{ code: string; path: string }> }
  assert.deepEqual(sentBack.refusals.map((refusal) => [refusal.code, refusal.path]),
    [['unknown_field', '/where/field']])
})

test('two invalid answers leave the person to build it: unavailable', async () => {
  const wrong = { query: records({ kind: 'predicate', field: 'stage', op: 'eq', value: 'Won' }) }
  const model = fake([wrong, { not: 'a query' }])
  assert.deepEqual(await draft(model.client), { state: 'unavailable' })
  assert.equal(model.calls.length, 2, 'one repair round, never a third call')
})

test('the model saying the columns cannot answer is cannot, with its reason', async () => {
  const model = fake([{ query: null, reason: 'Tabulka nemá sloupec s cenou.' }])
  assert.deepEqual(await draft(model.client, 'nejlevnější hospody'),
    { state: 'cannot', reason: 'Tabulka nemá sloupec s cenou.' })
})

test('no model, or a failed call, is unavailable', async () => {
  assert.deepEqual(await draft(null), { state: 'unavailable' })
  assert.deepEqual(await draft(fake([new Error('provider down')]).client), { state: 'unavailable' })
})
