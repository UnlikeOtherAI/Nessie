import assert from 'node:assert/strict'
import test from 'node:test'

import { admissionFor } from '../src/run/memory-admission.js'

const input = {
  agentId: 'agent', askerUserId: 'installer', runId: 'run', teamId: 'team',
  identity: { organizationId: 'org', teamId: 'team', subject: 'subject', tokenVersion: null },
}
const thought = {
  audience_id: 'team', audience_type: 'team', content: 'Check the total before issuing the refund.',
  id: 'thought', team_id: 'team',
  metadata: { memory_origin: 'agent_store_install', kind: 'procedure',
    store: { listingId: 'listing', versionId: 'version', itemId: 'item' } } as Record<string, unknown>,
}

test('published learning admits one artifact with its installing scope and current run', () => {
  const admission = admissionFor(thought, input)
  assert.ok(admission)
  assert.deepEqual(admission.body['sources'], [{ relation: 'supports', source: {
    epoch: 1, id: 'item', kind: 'artifact', revision: '1', rootId: 'version', scopeKey: 'team:team',
  } }])
  assert.equal(admission.cohort.agentId, 'agent')
  assert.equal(admission.cohort.teamId, 'team')
  assert.equal(admission.body['idempotencyKey'], 'nessie-thought:thought')
  assert.deepEqual(admission.body['proposal'], {
    applicability: 'When it is relevant.', descriptor: thought.content,
    evidence: admission.body['sources'], expectedRevisionId: null, manifest: null, markdown: thought.content,
    recordId: 'nessie-thought:thought', revalidateAfter: null, risk: 'read_only', role: 'procedure',
  })
})

test('ordinary source-less thoughts and incomplete publication origins cannot become admitted learning', () => {
  assert.equal(admissionFor({ ...thought, metadata: { kind: 'procedure', store: thought.metadata['store'] } }, input), null)
  assert.equal(admissionFor({ ...thought, metadata: { memory_origin: 'agent_store_install', store: { itemId: 'item' } } }, input), null)
  assert.equal(admissionFor({ ...thought, team_id: 'sibling' }, input), null)
})

test('private installs keep artifact evidence under their home conversation', () => {
  const admission = admissionFor({ ...thought, audience_type: 'channel', audience_id: 'private-home' }, input)
  assert.ok(admission)
  const sources = admission.body['sources'] as Array<{ source: { scopeKey: string } }>
  assert.equal(sources[0]?.source.scopeKey, 'channel:private-home')
})
