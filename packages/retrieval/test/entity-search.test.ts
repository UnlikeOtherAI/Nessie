import assert from 'node:assert/strict'
import test from 'node:test'
import { OBJECT_KINDS, SEARCH_KINDS, type SearchKind } from '@nessie/schemas'

import {
  EntitySearchCursorError,
  generatorSetOf,
  searchEntities,
  type EntitySearchGenerator,
  type GeneratorRequest,
  type SearchContinuation,
  type SearchEntitiesInput,
  type SearchGeneratorSet,
  type SearchHit,
} from '../src/index.js'

const viewer = { organizationId: 'org-a', teamId: 'team-a', userId: 'ada' }

const hitOf = (kind: SearchKind, id: string, exact = false): SearchHit => ({
  card: { ref: { kind, id }, title: id, context: null, state: null, updatedAt: null, destination: null, visual: null },
  passage: null,
  exact,
  basis: null,
} as unknown as SearchHit)

/** A local generator over a fixed, already admitted list. */
const listed = (kind: SearchKind, ids: string[], seen: GeneratorRequest[] = []): EntitySearchGenerator => ({
  kind,
  authority: 'local',
  usesQueryVector: false,
  search: async (request) => {
    seen.push(request)
    const exact = ids.filter((id) => request.query.exactIds.includes(id))
    const rest = ids.filter((id) => !exact.includes(id))
    return { state: 'searched', hits: [...exact.map((id) => hitOf(kind, id, true)), ...rest.map((id) => hitOf(kind, id))]
      .slice(0, request.take) }
  },
})

const outsideAll = (): Record<SearchKind, { notOffered: 'outside_search' }> =>
  Object.fromEntries(SEARCH_KINDS.map((kind) => [kind, { notOffered: 'outside_search' }])) as
    Record<SearchKind, { notOffered: 'outside_search' }>

/** A codec that keeps payloads in memory, as the route's sealed one does in effect. */
const memoryCodec = () => {
  const store = new Map<string, SearchContinuation>()
  return {
    seal: (payload: SearchContinuation) => {
      const token = `c${store.size}`
      store.set(token, payload)
      return token
    },
    open: (token: string) => {
      const payload = store.get(token)
      if (!payload) throw new Error('does not open')
      return payload
    },
  }
}

const run = (generators: Partial<SearchGeneratorSet>, request: Partial<SearchEntitiesInput['request']> = {},
  extra: Partial<SearchEntitiesInput> = {}) => searchEntities({
  viewer,
  request: { query: 'checkout total', mode: 'lexical', ...request },
  generators: { ...outsideAll(), ...generators } as SearchGeneratorSet,
  embedQuery: async () => null,
  embeddingModel: 'test-embed',
  continuation: memoryCodec(),
  ...extra,
})

test('coverage names every kind once, in order, and says why an unsearched kind was not searched', async () => {
  const result = await run({ ticket: listed('ticket', ['t1']), message: { notOffered: 'section_disabled' } },
    { kinds: ['ticket', 'message', 'document'] })
  assert.deepEqual(result.coverage.map((entry) => entry.kind), [...OBJECT_KINDS])
  const by = new Map(result.coverage.map((entry) => [entry.kind, entry]))
  assert.deepEqual(by.get('ticket'), { kind: 'ticket', state: 'searched', more: false })
  assert.deepEqual(by.get('message'), { kind: 'message', state: 'not_offered', reason: 'section_disabled' })
  assert.deepEqual(by.get('document'), { kind: 'document', state: 'not_offered', reason: 'outside_search' })
  assert.deepEqual(by.get('dashboard'), { kind: 'dashboard', state: 'not_offered', reason: 'outside_search' })
})

test('a kind left out of the request is not searched and says so', async () => {
  const seen: GeneratorRequest[] = []
  const result = await run({ ticket: listed('ticket', ['t1'], seen), message: listed('message', ['m1']) },
    { kinds: ['message'] })
  assert.equal(seen.length, 0)
  assert.deepEqual(result.coverage.find((entry) => entry.kind === 'ticket'),
    { kind: 'ticket', state: 'not_offered', reason: 'not_requested' })
})

test('kinds interleave by their own rank, exact matches lead, and a per-kind cap keeps one kind from filling the page',
  async () => {
    const result = await run({
      ticket: listed('ticket', ['t1', 't2', 't3', 't4']),
      message: listed('message', ['m1', 'm2', 'm3', 'm4', '00000000-0000-4000-8000-000000000001']),
    }, { query: 'checkout 00000000-0000-4000-8000-000000000001', perKind: 3, limit: 5 })
    assert.deepEqual(result.hits.map((hit) => hit.card.ref.id),
      ['00000000-0000-4000-8000-000000000001', 't1', 't2', 'm1', 't3'])
    const more = Object.fromEntries(result.coverage.flatMap((entry) =>
      entry.state === 'searched' ? [[entry.kind, entry.more]] : []))
    assert.deepEqual(more, { ticket: true, message: true })
  })

test('the exact id reaches every kind as a candidate and the lexical arm gets only the words', async () => {
  const seen: GeneratorRequest[] = []
  await run({ ticket: listed('ticket', [], seen) },
    { query: 'Přihlášení ticket:abc 00000000-0000-4000-8000-0000000000AA' })
  assert.deepEqual(seen[0]?.query.exactIds, ['00000000-0000-4000-8000-0000000000aa', 'abc'])
  assert.equal(seen[0]?.query.lexical, 'přihlášení:*')
})

test('one query vector is fetched, outside the generators, only for hybrid and only when a kind uses one', async () => {
  let calls = 0
  const embedQuery = async () => { calls += 1; return [0.1, 0.2] }
  const vectorKind: EntitySearchGenerator = { ...listed('ticket', ['t1']), usesQueryVector: true }
  await run({ ticket: vectorKind, message: listed('message', []) }, { mode: 'lexical' }, { embedQuery })
  assert.equal(calls, 0)
  await run({ message: listed('message', []) }, { mode: 'hybrid' }, { embedQuery })
  assert.equal(calls, 0)
  const seen: GeneratorRequest[] = []
  await run({ ticket: { ...vectorKind, search: async (request) => { seen.push(request); return { state: 'searched',
    hits: [] } } }, message: listed('message', []) }, { mode: 'hybrid' }, { embedQuery })
  assert.equal(calls, 1)
  assert.deepEqual(seen[0]?.query.embedding, [0.1, 0.2])
})

test('a slow remote authority is cut off at its deadline and named, and local results still return', async () => {
  const slow: EntitySearchGenerator = {
    kind: 'mail_thread', authority: 'remote', usesQueryVector: false,
    search: (request) => new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ state: 'searched', hits: [hitOf('mail_thread', 'late')] }), 5_000)
      request.signal.addEventListener('abort', () => clearTimeout(timer))
    }),
  }
  const failing: EntitySearchGenerator = {
    kind: 'crm_record', authority: 'remote', usesQueryVector: false,
    search: async () => { throw new Error('provider down') },
  }
  const started = Date.now()
  const result = await run({ ticket: listed('ticket', ['t1']), mail_thread: slow, crm_record: failing }, {},
    { remoteDeadlineMs: 50 })
  assert.ok(Date.now() - started < 2_000)
  assert.deepEqual(result.hits.map((hit) => hit.card.ref.id), ['t1'])
  const by = new Map(result.coverage.map((entry) => [entry.kind, entry]))
  assert.deepEqual(by.get('mail_thread'), { kind: 'mail_thread', state: 'timed_out' })
  assert.deepEqual(by.get('crm_record'), { kind: 'crm_record', state: 'unavailable' })
})

test('a remote kind reports not connected, and a partial one keeps its sources', async () => {
  const notConnected: EntitySearchGenerator = { kind: 'mail_thread', authority: 'remote', usesQueryVector: false,
    search: async () => ({ state: 'not_connected' }) }
  const partial: EntitySearchGenerator = { kind: 'crm_record', authority: 'remote', usesQueryVector: false,
    search: async () => ({ state: 'partial', reason: 'remote_admission', hits: [hitOf('crm_record', 'r1')],
      sources: [{ label: 'DeepCRM', state: 'partial' }] }) }
  const result = await run({ mail_thread: notConnected, crm_record: partial })
  const by = new Map(result.coverage.map((entry) => [entry.kind, entry]))
  assert.deepEqual(by.get('mail_thread'), { kind: 'mail_thread', state: 'not_connected' })
  assert.deepEqual(by.get('crm_record'), { kind: 'crm_record', state: 'partial', more: false,
    reason: 'remote_admission', sources: [{ label: 'DeepCRM', state: 'partial' }] })
})

test('one kind pages to the end through a continuation bound to its viewer and request', async () => {
  const ids = Array.from({ length: 7 }, (_, index) => `t${index + 1}`)
  const continuation = memoryCodec()
  const page = (cursor?: string, over: Partial<SearchEntitiesInput> = {}) => run({ ticket: listed('ticket', ids) },
    { kinds: ['ticket'], limit: 3, ...(cursor ? { cursor } : {}) }, { continuation, ...over })
  const first = await page()
  assert.deepEqual(first.hits.map((hit) => hit.card.ref.id), ['t1', 't2', 't3'])
  assert.ok(first.next)
  const second = await page(first.next!)
  assert.deepEqual(second.hits.map((hit) => hit.card.ref.id), ['t4', 't5', 't6'])
  const third = await page(second.next!)
  assert.deepEqual(third.hits.map((hit) => hit.card.ref.id), ['t7'])
  assert.equal(third.next, null)
  assert.deepEqual(third.coverage.find((entry) => entry.kind === 'ticket'),
    { kind: 'ticket', state: 'searched', more: false })

  await assert.rejects(page(first.next!, { viewer: { ...viewer, userId: 'ben' } }), EntitySearchCursorError)
  await assert.rejects(page(first.next!, { viewer: { ...viewer, teamId: 'team-b' } }), EntitySearchCursorError)
  await assert.rejects(run({ ticket: listed('ticket', ids) }, { kinds: ['ticket'], query: 'other words',
    cursor: first.next! }, { continuation }), EntitySearchCursorError)
  await assert.rejects(page(first.next!, { now: () => Date.now() + 11 * 60 * 1000 }), EntitySearchCursorError)
  await assert.rejects(page('forged'), EntitySearchCursorError)
})

test('a caller that searches one kind says every other kind is outside its search', async () => {
  const result = await searchEntities({
    viewer, request: { query: 'checkout', mode: 'lexical', kinds: ['ticket'] },
    generators: generatorSetOf(listed('ticket', ['t1'])),
    embedQuery: async () => null, embeddingModel: null, continuation: memoryCodec(),
  })
  assert.deepEqual(result.hits.map((hit) => hit.card.ref.id), ['t1'])
  assert.deepEqual(result.coverage.find((entry) => entry.kind === 'message'),
    { kind: 'message', state: 'not_offered', reason: 'outside_search' })
})

test('a throwing local generator leaves its kind unavailable with a safe reason while the other kinds return', async () => {
  const secretFault = new Error('column reference "organization_id" is ambiguous in /internal/query.sql')
  const failing: EntitySearchGenerator = {
    kind: 'memory', authority: 'local', usesQueryVector: false,
    search: async () => { throw secretFault },
  }
  const logged: { error: unknown; kind: SearchKind; authority: string }[] = []
  const result = await run({
    ticket: listed('ticket', ['t1']),
    memory: failing,
    message: listed('message', ['m1']),
  }, {}, {
    onError: (error, context) => logged.push({ error, ...context }),
  })

  assert.deepEqual(new Set(result.hits.map((hit) => hit.card.ref.id)), new Set(['t1', 'm1']))
  const by = new Map(result.coverage.map((entry) => [entry.kind, entry]))
  assert.deepEqual(by.get('memory'), { kind: 'memory', state: 'unavailable', reason: 'search_failed' })
  assert.equal(by.get('ticket')?.state, 'searched')
  assert.equal(by.get('message')?.state, 'searched')
  assert.equal(logged.length, 1)
  assert.equal(logged[0]?.error, secretFault)
  assert.equal(logged[0]?.kind, 'memory')
  assert.equal(JSON.stringify(result).includes(secretFault.message), false, 'fault details never reach the client')
})
