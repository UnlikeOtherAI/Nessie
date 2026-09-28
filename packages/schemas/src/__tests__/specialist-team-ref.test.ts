import assert from 'node:assert/strict'
import test from 'node:test'
import { readSpecialistTeamRef, SpecialistTeamRefSchema } from '../specialist-team-ref.js'

const reference = {
  schemaVersion: 1 as const,
  rootAgentId: '11111111-1111-4111-8111-111111111111',
  revision: '22222222-2222-4222-8222-222222222222',
}

test('saved team pointers accept only ids and a schema version, never private graph labels', () => {
  assert.deepEqual(readSpecialistTeamRef({ specialistTeamRef: reference }), reference)
  assert.equal(SpecialistTeamRefSchema.safeParse({ ...reference, names: ['Private librarian'] }).success, false)
  for (const value of [null, [], {}, { specialistTeamRef: { ...reference, revision: 'current' } }]) {
    assert.equal(readSpecialistTeamRef(value), null)
  }
})
