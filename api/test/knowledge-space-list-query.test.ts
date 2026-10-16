import assert from 'node:assert/strict'
import test from 'node:test'
import { KnowledgeSpaceListQuerySchema } from '../src/contracts/knowledge-base.js'

test('team-owned space selector accepts only an explicit boolean flag, never a team authority id', () => {
  assert.deepEqual(KnowledgeSpaceListQuerySchema.parse({}), {})
  for (const teamOwnedOnly of ['true', 'false']) {
    assert.deepEqual(KnowledgeSpaceListQuerySchema.parse({ teamOwnedOnly }), { teamOwnedOnly })
  }
  for (const teamOwnedOnly of ['1', '0', 'TRUE', '', '00000000-0000-4000-8000-000000000999', true, false]) {
    assert.equal(KnowledgeSpaceListQuerySchema.safeParse({ teamOwnedOnly }).success, false)
  }
  assert.deepEqual(KnowledgeSpaceListQuerySchema.parse({ teamOwnedOnly: 'true',
    teamId: '00000000-0000-4000-8000-000000000999' }), { teamOwnedOnly: 'true' },
  'the existing unknown-query stripping never introduces a caller-chosen team id')
})

test('team-owned selector preserves direction, opaque cursors, project/personal/archive inputs and the 200 limit', () => {
  const query = { cursor: '2026-10-16T09:00:00.000Z|00000000-0000-4000-8000-000000000001',
    direction: 'backward', teamOwnedOnly: 'true', includePersonal: 'true', includeArchived: 'false',
    projectId: '00000000-0000-4000-8000-000000000002', limit: '200' }
  assert.deepEqual(KnowledgeSpaceListQuerySchema.parse(query), { ...query, limit: 200 })
  assert.equal(KnowledgeSpaceListQuerySchema.safeParse({ ...query, limit: '201' }).success, false)
  assert.equal(KnowledgeSpaceListQuerySchema.safeParse({ ...query, limit: '0' }).success, false)
})
