import assert from 'node:assert/strict'
import test from 'node:test'

import { MeResponseSchema } from '@nessie/schemas'

import { selectedTeamInterface } from '../src/facades/team/interface'

/**
 * The selected team's interface comes from the session's `/me` context. The
 * live answer is not schema-parsed in the admin, so the selector itself must
 * read an older server's answer, without the field, as `work`.
 */

const context = { organizationId: 'org', projectId: 'project', teamId: 'team' }

test('the selected team uses the interface its session context names', () => {
  assert.equal(selectedTeamInterface({ context: { ...context, teamInterface: 'family' } }), 'family')
  assert.equal(selectedTeamInterface({ context: { ...context, teamInterface: 'work' } }), 'work')
})

test('signed out, an older server and an unknown value all read as work', () => {
  assert.equal(selectedTeamInterface(null), 'work')
  assert.equal(selectedTeamInterface(undefined), 'work')
  assert.equal(selectedTeamInterface({ context }), 'work')
  assert.equal(selectedTeamInterface({ context: { ...context, teamInterface: 'school' as never } }), 'work')
})

test('a session snapshot saved before the field existed restores as work', () => {
  const restored = MeResponseSchema.parse({
    user: { id: '00000000-0000-4000-8000-000000000001', email: 'reader@example.test', displayName: 'Reader',
      roleIds: [], superAdmin: false },
    session: { sessionId: 'session', issuedAt: '2026-11-01T00:00:00.000Z' },
    context: { organizationId: '00000000-0000-4000-8000-000000000002',
      projectId: '00000000-0000-4000-8000-000000000003',
      teamId: '00000000-0000-4000-8000-000000000004', bootstrapMode: false },
    auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  })
  assert.equal(selectedTeamInterface(restored), 'work')
})
