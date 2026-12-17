import assert from 'node:assert/strict'
import test from 'node:test'

import { NO_SELECTED_TEAM_ID } from '../src/team-scope.js'
import { attachGuestReach, guestReachIncludesProject, guestReachOf, reachOf } from '../src/team-reach.js'

test('a member reaches the selected team', () => {
  assert.deepEqual(reachOf({ teamId: 'team-1' }), { kind: 'team', teamId: 'team-1' })
})

test('a guest reaches only the projects attached to the exact tenant admission built', () => {
  const tenant = { organizationId: 'org-1', teamId: NO_SELECTED_TEAM_ID }
  attachGuestReach(tenant, { teamId: 'team-1', projectIds: ['p-1', 'p-2', 'p-1'] })
  assert.deepEqual(reachOf(tenant), { kind: 'projects', teamId: 'team-1', projectIds: ['p-1', 'p-2'] })

  const reach = guestReachOf(tenant)
  assert.ok(reach)
  assert.equal(guestReachIncludesProject(reach, 'p-2'), true)
  assert.equal(guestReachIncludesProject(reach, 'p-3'), false)
  assert.equal(guestReachIncludesProject(reach, null), false)
  assert.throws(() => (reach.projectIds as string[]).push('p-3'))
})

test('a copied tenant carries no reach and names no team', () => {
  const tenant = { organizationId: 'org-1', teamId: NO_SELECTED_TEAM_ID }
  attachGuestReach(tenant, { teamId: 'team-1', projectIds: ['p-1'] })
  const copy = { ...tenant }
  assert.equal(guestReachOf(copy), null)
  assert.deepEqual(reachOf(copy), { kind: 'team', teamId: NO_SELECTED_TEAM_ID })
  assert.equal(guestReachOf(JSON.parse(JSON.stringify(tenant)) as object), null)
})

test('a guest with no shared project reaches nothing in the team', () => {
  const tenant = { teamId: NO_SELECTED_TEAM_ID }
  attachGuestReach(tenant, { teamId: 'team-1', projectIds: [] })
  const reach = guestReachOf(tenant)
  assert.ok(reach)
  assert.equal(guestReachIncludesProject(reach, 'p-1'), false)
})

test('a reach must name a real team', () => {
  assert.throws(() => attachGuestReach({}, { teamId: '', projectIds: ['p-1'] }), /GUEST_REACH_TEAM_REQUIRED/)
  assert.throws(() => attachGuestReach({}, { teamId: NO_SELECTED_TEAM_ID, projectIds: ['p-1'] }),
    /GUEST_REACH_TEAM_REQUIRED/)
})
