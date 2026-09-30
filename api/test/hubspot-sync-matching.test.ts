import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ModelClient } from '@nessie/runtime'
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
