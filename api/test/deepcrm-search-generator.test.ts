import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import { generatorSetOf, searchEntities, type SearchContinuationCodec } from '@nessie/retrieval'
import { decodeCompositeEntityId, type AuthorizedActionContext, type CrmRecordKind } from '@nessie/schemas'

import { createDeepCrmRecordProvider } from '../src/services/comms/crm-records/deepcrm.js'
import {
  createDeepCrmSearchGenerator, deepCrmRecordSearch, type CrmRecordSearch,
} from '../src/services/comms/crm-records/deepcrm-search-generator.js'

/**
 * CRM records through DeepCRM (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md,
 * evals CL-B3, CL-F2, CL-U1–U3). The generator is wired but not offered until
 * CL-B3 holds; these tests hold Nessie's half of it: a search reaches DeepCRM
 * only as `crm_records_query` with the name filter, read as the person, and
 * nothing is filtered, counted or ranked after DeepCRM's own page.
 */

const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const VIEWER = { organizationId: '11111111-1111-4111-8111-111111111111', teamId: TEAM_ID,
  userId: '22222222-2222-4222-8222-222222222222' }
const ACTOR = { actor: { actorType: 'user', actorId: VIEWER.userId }, tenant: VIEWER,
  actionContext: { requestId: 'r1' } } as unknown as AuthorizedActionContext
const codec: SearchContinuationCodec = {
  seal: (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url'),
  open: (token) => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown,
}
const ok = (structuredContent: Record<string, unknown>): McpToolResult => ({
  content: [], isError: false, structuredContent,
})
const object = (slug: string) => ({ id: `native-${slug}`, slug, primary_attribute: 'name', archived_at: null,
  attributes: [{ slug: 'name', name: 'Name', type: 'text', value_source: 'stored', config: {}, archived_at: null }] })
const record = (id: string, slug: string, name: string) => ({ id, object_type: slug, display_name: name, version: 1,
  data: { name }, redacted_attributes: [] })

const search = (generator: ReturnType<typeof createDeepCrmSearchGenerator>, query: string, limit = 20) =>
  searchEntities({ viewer: VIEWER, request: { query, mode: 'lexical', kinds: ['crm_record'], limit },
    generators: generatorSetOf(generator), embedQuery: async () => null, embeddingModel: null, continuation: codec })

test('a CRM search reaches DeepCRM only as its admitted record query with the name filter, read as the person',
  async () => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const native = { contacts: 'person', businesses: 'company' } as const
    const page = { person: [record('p1', 'person', 'Adéla Nováková'), record('p2', 'person', 'Adéla Kovářová')],
      company: [record('c1', 'company', 'Adéla Studio')] }
    const providerFor = (kind: 'contacts' | 'businesses') => createDeepCrmRecordProvider({ objectType: native[kind],
      protectedFields: [], call: async (tool, args) => {
        if (tool === 'crm_schema_get') return ok(object(native[kind]))
        calls.push({ tool, args })
        return ok({ records: page[native[kind]], next_cursor: 'more-in-deepcrm' })
      } })
    const service = {
      list: async (actor: AuthorizedActionContext, kind: CrmRecordKind, input: { teamId?: string; query?: string;
        limit: number }) => {
        assert.equal(actor, ACTOR)
        assert.equal(input.teamId, TEAM_ID)
        const listed = await providerFor(kind as 'contacts' | 'businesses').list({ query: input.query, limit: input.limit })
        return { records: listed.records.map((item) => ({ ...item, teamId: TEAM_ID, provider: 'deepcrm' as const })),
          scopes: [{ teamId: TEAM_ID, status: 'ready', nextCursor: listed.nextCursor }], nextCursor: null }
      },
      revisions: async (_actor: AuthorizedActionContext, scope: { kind: CrmRecordKind }) =>
        ({ objectType: native[scope.kind as 'contacts' | 'businesses'] }),
    }
    const generator = createDeepCrmSearchGenerator(deepCrmRecordSearch(service as never, ACTOR, TEAM_ID))
    const result = await search(generator, 'crm_record:deepcrm/person/x Adéla', 2)
    assert.deepEqual(calls, ['person', 'company'].map((slug) => ({ tool: 'crm_records_query', args: {
      object_type: slug, record_state: 'active', limit: 3, filter: { attribute: 'name', op: 'contains', value: 'Adéla' },
    } })))
    // DeepCRM's own order, interleaved by rank; nothing is filtered or counted after its page.
    assert.deepEqual(result.hits.map((hit) => decodeCompositeEntityId('crm_record', hit.card.ref.id)),
      [['deepcrm', 'person', 'p1'], ['deepcrm', 'company', 'c1']])
    assert.deepEqual(result.hits.map((hit) => [hit.card.destination, hit.passage]), [
      [`/comms/customers/deepcrm/${TEAM_ID}/p1`, { text: 'Adéla Nováková', field: 'name', label: null }],
      [`/comms/businesses/deepcrm/${TEAM_ID}/c1`, { text: 'Adéla Studio', field: 'name', label: null }],
    ])
    assert.deepEqual(result.coverage.find((entry) => entry.kind === 'crm_record'), {
      kind: 'crm_record', state: 'searched', more: true,
      sources: [{ label: 'contacts', state: 'searched' }, { label: 'businesses', state: 'searched' }],
    })
  })

test('a failing or late surface is named, a team without a CRM is not connected', async () => {
  const failing: CrmRecordSearch = async (surface) => {
    if (surface === 'businesses') throw new Error('DeepCRM is unavailable.')
    return [{ id: 'p1', displayName: 'Kovář', teamId: TEAM_ID, objectType: 'person' }]
  }
  const partial = await search(createDeepCrmSearchGenerator(failing), 'kovar')
  assert.deepEqual(partial.coverage.find((entry) => entry.kind === 'crm_record'), {
    kind: 'crm_record', state: 'partial', reason: 'some_sources', more: false,
    sources: [{ label: 'contacts', state: 'searched' }, { label: 'businesses', state: 'unavailable' }],
  })
  assert.deepEqual(partial.hits.map((hit) => hit.card.title), ['Kovář'])
  const none = await search(createDeepCrmSearchGenerator(async () => null), 'kovar')
  assert.deepEqual(none.coverage.find((entry) => entry.kind === 'crm_record'), { kind: 'crm_record',
    state: 'not_connected' })
  const late = await searchEntities({ viewer: VIEWER, request: { query: 'kovar', mode: 'lexical' },
    generators: generatorSetOf(createDeepCrmSearchGenerator(() => new Promise(() => undefined))),
    embedQuery: async () => null, embeddingModel: null, continuation: codec, remoteDeadlineMs: 50 })
  assert.deepEqual(late.coverage.find((entry) => entry.kind === 'crm_record'), { kind: 'crm_record',
    state: 'timed_out' })
})

test('a team whose CRM search is unavailable reports it rather than an empty answer', async () => {
  const service = {
    list: async () => ({ records: [], scopes: [{ teamId: TEAM_ID, status: 'CRM_SEARCH_UNSUPPORTED',
      nextCursor: null }], nextCursor: null }),
    revisions: async () => ({ objectType: 'person' }),
  }
  const result = await search(createDeepCrmSearchGenerator(deepCrmRecordSearch(service as never, ACTOR, TEAM_ID)),
    'acme')
  assert.deepEqual(result.coverage.find((entry) => entry.kind === 'crm_record'), {
    kind: 'crm_record', state: 'partial', reason: 'some_sources', more: false,
    sources: [{ label: 'contacts', state: 'unavailable' }, { label: 'businesses', state: 'unavailable' }],
  })
})
