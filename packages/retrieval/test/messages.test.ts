import assert from 'node:assert/strict'
import test from 'node:test'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'

import { buildLexicalTsQuery } from '../src/lexical-query.js'
import {
  createMessageSearchGenerator,
  UNRESTRICTED_MESSAGES,
  type MessageThreadAdmission,
  type SqlReader,
} from '../src/messages.js'
import type { GeneratorQuery } from '../src/entity-search-types.js'

const viewer = {
  organizationId: '44444444-4444-4444-4444-444444444444',
  teamId: '66666666-6666-6666-6666-666666666666',
  userId: '55555555-5555-5555-5555-555555555555',
}
const room = '33333333-3333-3333-3333-333333333333'
const first = '11111111-1111-1111-1111-111111111111'
const second = '22222222-2222-2222-2222-222222222222'
const agent = '88888888-8888-8888-8888-888888888888'
const mailbox = '99999999-9999-9999-9999-999999999999'
/** The thread rule's answer for one room: its own threads, one agent's conversations, one mailbox. */
const threadsIn = (...channelIds: string[]): MessageThreadAdmission => ({
  channelIds, roomThreads: true, agentIds: [agent], mailboxIds: [mailbox],
})
/** A run's scope over those threads: only messages with no basis. */
const scopeIn = (...channelIds: string[]) => ({ threads: threadsIn(...channelIds), basis: UNRESTRICTED_MESSAGES })

const query = (text: string, extra: Partial<GeneratorQuery> = {}): GeneratorQuery => ({
  text, lexical: buildLexicalTsQuery(text), mode: 'lexical', embedding: null, embeddingModel: null, exactIds: [],
  ...extra,
})

type Statement = { sql: string; params: unknown[] }

/** A reader that answers each statement by its shape and records what it was asked. */
const recordingReader = (rows: { arm?: unknown[]; cards?: unknown[] } = {}) => {
  const statements: Statement[] = []
  const reader: SqlReader = {
    query: async (sql, params) => {
      statements.push({ sql, params })
      if (sql.includes('agent_name')) return { rows: rows.cards ?? [] }
      return { rows: rows.arm ?? [] }
    },
  }
  return { reader, statements }
}

const card = (id: string, content: string, extra: Record<string, unknown> = {}) => ({
  id, thread_id: '77777777-7777-7777-7777-777777777777', root_message_id: null, content, role: 'user',
  metadata: {}, agent_id: null, agent_name: null, user_id: viewer.userId, on_behalf_of_user_id: null,
  created_at: new Date('2026-12-01T10:00:00Z'), channel_id: room, channel_label: 'ops',
  channel_visibility: 'protected', disclosure_sources: null, ...extra,
})

/** Where admission sits in a statement: every clause before the first ORDER BY or LIMIT. */
const admissionBeforeLimit = (sql: string) => {
  const from = sql.indexOf('FROM messages m')
  const end = Math.min(...[sql.lastIndexOf('\n      ORDER BY'), sql.lastIndexOf('LIMIT')]
    .filter((at) => at > from), sql.length)
  const head = sql.slice(from, end)
  for (const clause of [
    'c.organization_id = $', 'c.deleted_at IS NULL', 'p.team_id = $', 't.channel_id = ANY($',
    't.agent_id IS NULL AND $', 't.agent_id = ANY($', 'ec.mailbox_id <> ALL($',
    'm.deleted_at IS NULL', `m.role <> 'system'`, 'NOT EXISTS (SELECT 1 FROM message_basis_scopes',
  ]) assert.ok(head.includes(clause), `missing before the limit: ${clause}\n${sql}`)
}

test('every statement carries the viewer admission before its order and limit, in the simple configuration', async () => {
  const { reader, statements } = recordingReader({
    arm: [{ id: first, created_at: new Date(), rank: 1 }],
    cards: [card(first, 'Zaokrouhlování faktur nesedí')],
  })
  const generator = createMessageSearchGenerator(reader, scopeIn(room))
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0.1)
  const outcome = await generator.search({
    viewer, take: 5, signal: new AbortController().signal,
    query: query(`zaokrouhlování ${first}`, {
      lexical: buildLexicalTsQuery('zaokrouhlování'),
      mode: 'hybrid', embedding: vector, embeddingModel: 'test', exactIds: [first, 'not-a-uuid'],
    }),
  })

  // Exact ids, words, meaning and the card read: four statements, each admitted.
  assert.equal(statements.length, 4)
  for (const statement of statements) {
    admissionBeforeLimit(statement.sql)
    assert.doesNotMatch(statement.sql, /'english'/)
    assert.ok(statement.params.includes(viewer.organizationId))
    assert.ok(statement.params.includes(viewer.teamId))
    // The thread rule's sets ride in every statement.
    assert.ok(statement.params.some((param) => Array.isArray(param) && param.includes(agent)))
    assert.ok(statement.params.some((param) => Array.isArray(param) && param.includes(mailbox)))
  }
  assert.match(statements[1]!.sql, /to_tsvector\('simple', m\.content\) @@ q/)
  assert.match(statements[1]!.sql, /to_tsquery\('simple', \$\d+\)/)
  assert.ok(statements[1]!.params.includes('zaokrouhlování:*'))
  assert.match(statements[2]!.sql, /message_embeddings/)
  assert.match(statements[2]!.sql, /WITH admitted AS MATERIALIZED/)
  assert.match(statements[2]!.sql,
    /FROM admitted\s+WHERE 1 - distance >= \$\d+\s+ORDER BY distance, created_at DESC, id/)
  // A malformed exact id never reaches SQL; the well-formed one goes through the admitted query.
  assert.match(statements[0]!.sql, /m\.id = ANY\(\$\d+::uuid\[\]\)/)
  assert.ok(statements[0]!.params.some((param) => Array.isArray(param) && param.length === 1 && param[0] === first))
  assert.ok(!statements[0]!.params.some((param) => Array.isArray(param) && param.includes('not-a-uuid')))

  assert.equal(outcome.state, 'searched')
  const hit = outcome.state === 'searched' ? outcome.hits[0] : undefined
  assert.equal(hit?.card.ref.id, first)
  assert.equal(hit?.exact, true)
  assert.equal(hit?.passage?.field, 'body')
  assert.equal(hit?.passage?.text, 'Zaokrouhlování faktur nesedí')
  assert.equal(hit?.card.destination, `/channels/${room}/threads/77777777-7777-7777-7777-777777777777/replies/${first}`)
  assert.deepEqual(hit?.basis, {
    channelId: room, threadId: '77777777-7777-7777-7777-777777777777', channelVisibility: 'protected',
    lineage: {
      agentId: null, metadata: {}, onBehalfOfUserId: null, role: 'user', userId: viewer.userId, disclosureSources: [],
    },
    threadAgent: null,
  })
})

test('a person\'s basis admission is in every statement before the limit: held scopes and lifted ids', async () => {
  const board = '12121212-1212-1212-1212-121212121212'
  const lifted = '34343434-3434-3434-3434-343434343434'
  const { reader, statements } = recordingReader({
    arm: [{ id: first, created_at: new Date(), rank: 1 }],
    cards: [card(first, 'deploy notes')],
  })
  await createMessageSearchGenerator(reader, {
    threads: threadsIn(room),
    basis: { kind: 'viewer', heldScopes: [{ scopeType: 'channel', scopeId: board }], liftedMessageIds: [lifted] },
  }).search({
    viewer, take: 5, signal: new AbortController().signal,
    query: query(`deploy ${first}`, {
      lexical: buildLexicalTsQuery('deploy'), mode: 'hybrid',
      embedding: Array<number>(EMBEDDING_DIMENSIONS).fill(0.1), embeddingModel: 'test', exactIds: [first],
    }),
  })
  assert.equal(statements.length, 4)
  for (const statement of statements) {
    const from = statement.sql.indexOf('FROM messages m')
    const limit = statement.sql.lastIndexOf('LIMIT')
    const head = statement.sql.slice(from, limit > from ? limit : statement.sql.length)
    assert.match(head, /unnest\(\$\d+::text\[\], \$\d+::text\[\]\) AS held/)
    assert.match(head, /OR m\.id = ANY\(\$\d+::uuid\[\]\)\)/)
    // Never the run's blanket exclusion: a held basis is admitted, not left out.
    assert.doesNotMatch(head, /WHERE mbs\.message_id = m\.id\)/)
    assert.ok(statement.params.some((param) => Array.isArray(param) && param.includes('channel')))
    assert.ok(statement.params.some((param) => Array.isArray(param) && param.includes(board)))
    assert.ok(statement.params.some((param) => Array.isArray(param) && param.includes(lifted)))
  }
})

test('an empty reach, or a query with nothing to match, asks the database nothing', async () => {
  const { reader, statements } = recordingReader()
  assert.deepEqual(await createMessageSearchGenerator(reader, scopeIn()).search({
    viewer, take: 5, signal: new AbortController().signal, query: query('anything'),
  }), { state: 'searched', hits: [] })
  assert.deepEqual(await createMessageSearchGenerator(reader, scopeIn(room)).search({
    viewer, take: 5, signal: new AbortController().signal, query: query('…', { lexical: null }),
  }), { state: 'searched', hits: [] })
  assert.equal(statements.length, 0)
})

test('lexical mode never runs the meaning arm, even when a vector is at hand', async () => {
  const { reader, statements } = recordingReader()
  await createMessageSearchGenerator(reader, scopeIn(room)).search({
    viewer, take: 5, signal: new AbortController().signal,
    query: query('deploy', { embedding: Array<number>(EMBEDDING_DIMENSIONS).fill(0.1), embeddingModel: 'test' }),
  })
  assert.equal(statements.length, 1)
  assert.doesNotMatch(statements[0]!.sql, /message_embeddings/)
})

test('narrowing is part of the admitted statement, not a filter after it', async () => {
  const { reader, statements } = recordingReader()
  await createMessageSearchGenerator(reader, {
    threads: threadsIn(room), basis: UNRESTRICTED_MESSAGES, authorUserId: viewer.userId, senderId: second,
    createdBefore: new Date('2026-12-02T00:00:00Z'), createdAfter: new Date('2026-11-01T00:00:00Z'),
  }).search({ viewer, take: 5, signal: new AbortController().signal, query: query('deploy') })
  const sql = statements[0]!.sql
  const head = sql.slice(sql.indexOf('WHERE'), sql.lastIndexOf('ORDER BY'))
  assert.match(head, /m\.user_id = \$\d+::uuid/)
  assert.match(head, /\(m\.user_id = \$\d+::uuid OR m\.agent_id = \$\d+::uuid\)/)
  assert.match(head, /m\.created_at < \$\d+/)
  assert.match(head, /m\.created_at > \$\d+/)
})

test('a notice that is a server key is never quoted, and its card says the key', async () => {
  const { reader } = recordingReader({
    arm: [{ id: first, created_at: new Date(), rank: 1 }],
    cards: [card(first, 'provider_rejected', {
      role: 'assistant', user_id: null, agent_id: second, agent_name: 'Reed',
      metadata: { agentFailureNotice: { key: 'provider_rejected', provider: 'openrouter', model: 'x/y' } },
    })],
  })
  const outcome = await createMessageSearchGenerator(reader, scopeIn(room)).search({
    viewer, take: 5, signal: new AbortController().signal, query: query('provider_rejected'),
  })
  const hit = outcome.state === 'searched' ? outcome.hits[0] : undefined
  assert.equal(hit?.card.title, '')
  assert.equal(hit?.passage, null)
  assert.equal(hit?.card.state, 'provider_rejected')
  assert.equal(hit?.card.context, 'Reed · #ops')
})

test('author names come from the injected reader, and a person without one is unnamed', async () => {
  const { reader } = recordingReader({
    arm: [{ id: first, created_at: new Date(), rank: 1 }, { id: second, created_at: new Date(), rank: 2 }],
    cards: [card(first, 'deploy notes'), card(second, 'deploy plan', { user_id: second })],
  })
  const outcome = await createMessageSearchGenerator(reader, {
    threads: threadsIn(room), basis: UNRESTRICTED_MESSAGES, authorNames: async () => new Map([[viewer.userId, 'Ada']]),
  }).search({ viewer, take: 5, signal: new AbortController().signal, query: query('deploy') })
  const contexts = outcome.state === 'searched' ? outcome.hits.map((hit) => hit.card.context) : []
  assert.deepEqual(contexts, ['Ada · #ops', '#ops'])
})
