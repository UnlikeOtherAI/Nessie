import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { z } from 'zod'
import type { McpToolResult } from '@nessie/mcp-client'
import { createDeepCrmSyncProvider } from '../src/services/hubspot-sync/deepcrm.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
import { saveSyncConfig } from '../src/services/hubspot-sync/configuration.js'
import { stepSyncRun } from '../src/services/hubspot-sync/runner.js'
import { startSyncRun } from '../src/services/hubspot-sync/runs.js'
import { resolveSyncScope } from '../src/services/hubspot-sync/scope.js'
import { field, record, withSyncFixture } from './hubspot-sync-fixture.js'

const result = (structuredContent: Record<string, unknown>, isError = false): McpToolResult => ({
  content: [], structuredContent, isError,
})
const attribute = (slug: string, type: string, isMulti: boolean, archivedAt: string | null = null) => ({
  slug, name: slug, type, is_multi: isMulti, is_required: false, is_unique: false,
  value_source: 'stored', archived_at: archivedAt,
})
const hasCode = (code: string) => (error: unknown) =>
  error instanceof HubSpotSyncError && error.code === code

test('identifier lookups match an exact list element or scalar, without substring matches', async () => {
  for (const [group, property, type, value] of [
    ['companies', 'domains', 'domain', 'example.com'],
    ['contacts', 'emails', 'email', 'anna@example.com'],
    ['companies', 'hubspot_sync_id', 'text', 'hubspot:123:companies:10'],
  ] as const) {
    for (const multi of type === 'text' ? [false] : [true, false]) {
      const values = [value, value, `other-${value}`]
      const rows = values.map((stored, index) => ({
        id: randomUUID(), object_type: group === 'companies' ? 'company' : 'person',
        display_name: `Customer ${index}`, version: 1, visibility: 'team', redacted_attributes: [],
        data: { [property]: multi ? [type === 'email' ? 'other@example.net' : 'example.net', stored] : stored },
      }))
      const provider = createDeepCrmSyncProvider(async (tool, args) => {
        if (tool === 'crm_schema_get') {
          assert.equal(args.object_type, rows[0]!.object_type)
          return result({ attributes: [attribute(property, type, multi)], relation_types: [] })
        }
        assert.equal(tool, 'crm_records_query')
        assert.equal(args.object_type, rows[0]!.object_type)
        const filter = z.object({ attribute: z.string(), op: z.string(), value: z.string() }).parse(args.filter)
        assert.equal(filter.attribute, property)
        assert.equal(filter.op, multi ? 'contains' : 'eq')
        assert.deepEqual(args.attributes, [property])
        const operand = type === 'text' ? filter.value : filter.value.toLowerCase()
        return result({
          records: rows.filter((row) => {
            const stored = row.data[property]
            return Array.isArray(stored) ? stored.includes(operand) : stored === operand
          }),
          next_cursor: null,
        })
      })
      const page = await provider.find(group, property, type === 'text' ? value : value.toUpperCase(), [property])
      assert.deepEqual(page.records.map((entry) => entry.id), rows.slice(0, 2).map((row) => row.id))
      assert.equal(page.nextCursor, null)
    }
  }
})

test('only typed identifier invalid-value refusals become per-record review failures', async () => {
  for (const [property, type, code, detail, expected] of [
    ['domains', 'domain', 'VALIDATION_FAILED', 'invalid_value', 'DEEPCRM_IDENTIFIER_INVALID'],
    ['emails', 'email', 'VALIDATION_FAILED', 'invalid_value', 'DEEPCRM_IDENTIFIER_INVALID'],
    ['domains', 'domain', 'VALIDATION_FAILED', 'unsupported_operator', 'DEEPCRM_VALIDATION_FAILED'],
    ['domains', 'domain', 'POLICY_DENIED', 'invalid_value', 'DEEPCRM_POLICY_DENIED'],
    ['domains', 'domain', 'APPROVAL_REQUIRED', undefined, 'DEEPCRM_APPROVAL_REQUIRED'],
    ['hubspot_sync_id', 'text', 'VALIDATION_FAILED', 'invalid_value', 'DEEPCRM_VALIDATION_FAILED'],
  ] as const) {
    const provider = createDeepCrmSyncProvider(async (tool) => tool === 'crm_schema_get'
      ? result({ attributes: [attribute(property, type, type !== 'text')], relation_types: [] })
      : result({ code, detail }, true))
    await assert.rejects(provider.find(type === 'email' ? 'contacts' : 'companies', property, 'bad', []), hasCode(expected))
  }
})

test('missing, archived and denied identifier schemas never become empty match results', async () => {
  for (const archived of [false, true]) {
    let queries = 0
    const provider = createDeepCrmSyncProvider(async (tool) => {
      if (tool === 'crm_schema_get') return result({
        attributes: archived ? [attribute('domains', 'domain', true, '2026-09-01T00:00:00Z')] : [],
        relation_types: [],
      })
      queries += 1
      return result({ records: [], next_cursor: null })
    })
    await assert.rejects(provider.find('companies', 'domains', 'example.com', []),
      hasCode(archived ? 'DEEPCRM_ATTRIBUTE_ARCHIVED' : 'DEEPCRM_UNKNOWN_ATTRIBUTE'))
    assert.equal(queries, 0)
  }
  const denied = createDeepCrmSyncProvider(async () => result({ code: 'POLICY_DENIED' }, true))
  await assert.rejects(denied.find('companies', 'domains', 'example.com', []), hasCode('DEEPCRM_POLICY_DENIED'))
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a dirty domain stays in review and the preview scans the next customer without writes', async () =>
  withSyncFixture(async (f) => {
    f.config.groups.companies!.fields.push({ deepcrm: 'domains', hubspot: ['domain'], codec: 'list', options: [] })
    const hubspotSchema = f.hubspot.provider.schema, deepcrmSchema = f.deepcrm.provider.schema
    f.hubspot.provider.schema = async (group) => [...await hubspotSchema(group), field('domain', 'string')]
    f.deepcrm.provider.schema = async (group) => [...await deepcrmSchema(group), field('domains', 'domain', { multi: true })]
    await saveSyncConfig(f.deps, f.scope, f.config)
    f.scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    f.hubspot.table('companies').set('dirty', record('hubspot', 'dirty', { name: 'Dirty', domain: 'bad domain' }))
    f.hubspot.table('companies').set('valid', record('hubspot', 'valid', { name: 'Valid', domain: 'example.com' }))
    f.deepcrm.provider.find = async (_group, _property, value) => {
      if (value === 'bad domain') throw new HubSpotSyncError('DEEPCRM_IDENTIFIER_INVALID')
      return { records: [], nextCursor: null }
    }
    const run = await startSyncRun(f.deps, f.scope)
    let final
    for (let step = 0; step < 10; step += 1) {
      final = await stepSyncRun(f.deps, f.scope, run.id, null)
      if (final.state !== 'scanning') break
    }
    assert.equal(final?.state, 'review')
    assert.equal(final?.scanned, 2)
    const items = await f.prisma.hubspotSyncItem.findMany({ where: { runId: run.id } })
    assert.equal(items.length, 2)
    assert.equal(items.find((item) => item.sourceId === 'dirty')?.reason, 'candidate_search_incomplete')
    assert.ok(items.every((item) => item.state === 'review' && item.decision === null))
    assert.ok(!JSON.stringify(items).includes('bad domain'))
    assert.equal(f.deepcrm.writes.length, 0)
    assert.equal(f.hubspot.writes.length, 0)
  }),
)
