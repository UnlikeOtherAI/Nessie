import assert from 'node:assert/strict'
import test from 'node:test'

import { isFullUoaRole, isUoaGuestRole, splitUoaTeamsByRole } from '../membership-roles.js'

test('only owner, admin, member and the legacy lead are full roles', () => {
  for (const role of ['owner', 'admin', 'member', 'lead', ' Member ', 'ADMIN']) assert.equal(isFullUoaRole(role), true)
  for (const role of ['guest', 'auditor', '', undefined, null, 7]) assert.equal(isFullUoaRole(role), false)
  assert.equal(isUoaGuestRole('guest'), true)
  assert.equal(isUoaGuestRole(' Guest '), true)
  assert.equal(isUoaGuestRole('member'), false)
})

test('a team counts by the role held in that exact team', () => {
  const split = splitUoaTeamsByRole(
    ['team-a', 'team-b', 'team-c', 'team-d', 'team-a'],
    { 'team-a': 'member', 'team-b': 'guest', 'team-c': 'auditor', 'team-e': 'owner' },
  )
  // team-d has no role and team-e is not listed: neither is membership.
  assert.deepEqual(split, {
    memberTeamIds: ['team-a'],
    memberTeamRoles: { 'team-a': 'member' },
    guestTeamIds: ['team-b'],
  })
})

test('an inherited property name is never read as a role', () => {
  const split = splitUoaTeamsByRole(['constructor', 'toString'], {})
  assert.deepEqual(split, { memberTeamIds: [], memberTeamRoles: {}, guestTeamIds: [] })
})
