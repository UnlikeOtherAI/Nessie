import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'

beforeTransportTest(mockPinnedFetch)

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createModelClient, type ModelClient } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { findSyncCandidates } from '../src/services/hubspot-sync/matching.js'
import type { SyncScope } from '../src/services/hubspot-sync/scope.js'
import { field, providerFixture, record } from './hubspot-sync-fixture.js'
const scope: SyncScope = {
  actor: {
    actor: { actorId: randomUUID(), actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: randomUUID() },
    actionContext: { requestId: randomUUID() },
  } as AuthorizedActionContext,
  team: {
    id: randomUUID(),
    projectId: randomUUID(),
    name: 'Sales',
    externalOrgId: 'org',
    externalTeamId: 'team',
  },
  connection: null,
}

test('a shared email only nominates a candidate for human review, including ambiguous and incomplete results', async () => {
  const source = providerFixture('hubspot'),
    destination = providerFixture('deepcrm')
  const mapping = [{ deepcrm: 'emails', hubspot: ['email'], codec: 'list' as const, options: [] }]
  const one = record('deepcrm', randomUUID(), { emails: ['anna@acme.test'] }, 'Anna Nováková')
  const two = record('deepcrm', randomUUID(), { emails: ['anna@acme.test'] }, 'Anna Novak')
  destination.table('contacts').set(one.id, one)
  const input = {
    group: 'contacts' as const,
    source: record('hubspot', '100', { email: 'anna@acme.test' }, 'Anna Novak'),
    sourceProvider: source.provider,
    destination: destination.provider,
    fields: mapping,
    schemas: { hubspot: [field('email', 'string')], deepcrm: [field('emails', 'email', { multi: true })] },
    scope,
    model: null,
  }
  assert.equal((await findSyncCandidates(input)).reason, 'exact_identifier')
  destination.table('contacts').set(two.id, two)
  assert.equal((await findSyncCandidates(input)).reason, 'ambiguous_identifier')
  destination.provider.find = async () => ({ records: [one], nextCursor: 'another-page' })
  assert.equal((await findSyncCandidates(input)).reason, 'candidate_search_incomplete')
  assert.equal(destination.writes.length, 0)
})
test('name and company meaning is model-judged; hallucinated IDs have no authority', async () => {
  const source = providerFixture('hubspot'),
    destination = providerFixture('deepcrm')
  const candidate = record('deepcrm', randomUUID(), {}, 'Anna Nováková')
  destination.table('contacts').set(candidate.id, candidate)
  const prompts: unknown[] = []
  let count = 0
  const model = {
    chatJson: async (messages: unknown, options: { usage: { teamId: string } }) => {
      prompts.push(messages)
      assert.equal(options.usage.teamId, scope.team.id)
      return count++ ? { ids: ['foreign-record', candidate.id] } : { queries: ['Anna Acme', 'Nováková'] }
    },
  } as unknown as ModelClient
  const answer = await findSyncCandidates({
    group: 'contacts',
    source: record('hubspot', '100', {}, 'Аня Новак'),
    sourceProvider: source.provider,
    destination: destination.provider,
    fields: [],
    schemas: { hubspot: [], deepcrm: [] },
    scope,
    model,
  })
  assert.equal(answer.reason, 'name_company_review')
  assert.deepEqual(
    answer.candidates.map((record) => record.id),
    [candidate.id],
  )
  assert.equal(prompts.length, 2)
  assert.ok(JSON.stringify(prompts).includes('untrusted data'))
  assert.equal(destination.writes.length, 0)
})
test('unavailable model or an unfinished search never establishes a new customer', async () => {
  const source = providerFixture('hubspot'),
    destination = providerFixture('deepcrm')
  destination.provider.search = async () => ({ records: [], nextCursor: 'more' })
  const answer = await findSyncCandidates({
    group: 'contacts',
    source: record('hubspot', '100', {}, 'ACM karl s.r.o.'),
    sourceProvider: source.provider,
    destination: destination.provider,
    fields: [],
    schemas: { hubspot: [], deepcrm: [] },
    scope,
    model: null,
  })
  assert.equal(answer.reason, 'candidate_search_incomplete')
  assert.deepEqual(answer.candidates, [])
  assert.equal(destination.writes.length, 0)
})

type CompletionRequest = {
  model: string
  max_tokens: number
  response_format: { type: string }
}
const withReasoningModel = async (
  respond: (request: CompletionRequest) => { content: string | null; finishReason: 'length' | 'stop' },
  run: (model: ModelClient) => Promise<void>,
) => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    assert.equal(input, 'https://ledger.unlikeotherai.com/v1/openrouter/chat/completions')
    const request = JSON.parse(String(init?.body)) as CompletionRequest
    const answer = respond(request)
    return new Response(JSON.stringify({
      model: request.model,
      choices: [{
        finish_reason: answer.finishReason,
        message: { content: answer.content, reasoning_content: 'Fixture reasoning before the answer.' },
      }],
      usage: {
        completion_tokens: answer.finishReason === 'length' ? request.max_tokens : 1_100,
        prompt_tokens: 100,
      },
    }))
  }) as typeof fetch
  const model = createModelClient({
    apiKey: 'fixture',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/openrouter',
    modelName: 'reasoning-crm-fixture',
    provider: 'deepseek',
    serviceId: 'openrouter',
  })
  try {
    await run(model)
  } finally {
    model.close()
    globalThis.fetch = originalFetch
  }
}

test('reasoning can finish query and ranking JSON through the real model client without authorising a write', async () => {
  const source = providerFixture('hubspot'), destination = providerFixture('deepcrm')
  const first = record('deepcrm', randomUUID(), {}, 'Anna Novak')
  const second = record('deepcrm', randomUUID(), {}, 'Anna Nováková')
  const queries: string[] = []
  destination.provider.search = async (_group, query) => {
    queries.push(query)
    return { records: query === 'Nováková' ? [first, second] : [], nextCursor: null }
  }
  const replies = [
    { queries: ['Anna Acme', 'Nováková'] },
    { ids: ['foreign-record', second.id] },
  ]
  await withReasoningModel((request) => {
    assert.equal(request.model, 'reasoning-crm-fixture')
    assert.deepEqual(request.response_format, { type: 'json_object' })
    // This provider fixture needs 900 reasoning tokens and 200 answer tokens.
    if (request.max_tokens < 1_100) return { content: null, finishReason: 'length' }
    assert.ok(replies.length, 'no additional inference or retry is expected')
    return { content: JSON.stringify(replies.shift()), finishReason: 'stop' }
  }, async (model) => {
    for (const formerAllowance of [250, 400]) {
      const result = await model.chatResult(
        [{ role: 'user', content: 'Return JSON.' }],
        { maxTokens: formerAllowance, responseFormat: { type: 'json_object' } },
      )
      assert.deepEqual(result, { text: '', finishReason: 'length' })
    }
    const answer = await findSyncCandidates({
      group: 'contacts',
      source: record('hubspot', '100', {}, 'Аня Новак'),
      sourceProvider: source.provider,
      destination: destination.provider,
      fields: [],
      schemas: { hubspot: [], deepcrm: [] },
      scope,
      model,
    })
    assert.equal(answer.reason, 'name_company_review')
    assert.deepEqual(queries, ['Anna Acme', 'Nováková'])
    assert.deepEqual(answer.candidates.map((candidate) => candidate.id), [second.id, first.id])
    assert.equal(replies.length, 0)
  })
  assert.equal(source.writes.length, 0)
  assert.equal(destination.writes.length, 0)
})

test('a still-truncated real-client response retains name-search review and never creates a customer', async () => {
  const source = providerFixture('hubspot'), destination = providerFixture('deepcrm')
  const candidate = record('deepcrm', randomUUID(), {}, 'Karl Acme')
  const queries: string[] = []
  let requests = 0
  destination.provider.search = async (_group, query) => {
    queries.push(query)
    return { records: [candidate], nextCursor: null }
  }
  await withReasoningModel(() => {
    requests += 1
    return { content: null, finishReason: 'length' }
  }, async (model) => {
    const answer = await findSyncCandidates({
      group: 'contacts',
      source: record('hubspot', '100', {}, 'ACM karl s.r.o.'),
      sourceProvider: source.provider,
      destination: destination.provider,
      fields: [],
      schemas: { hubspot: [], deepcrm: [] },
      scope,
      model,
    })
    assert.equal(answer.reason, 'matching_model_unavailable')
    assert.deepEqual(queries, ['ACM karl s.r.o.'])
    assert.deepEqual(answer.candidates.map((entry) => entry.id), [candidate.id])
    assert.equal(requests, 2, 'query and ranking fail without hidden retries')
  })
  assert.equal(source.writes.length, 0)
  assert.equal(destination.writes.length, 0)
})
