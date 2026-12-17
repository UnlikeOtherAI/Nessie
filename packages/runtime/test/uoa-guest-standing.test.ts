import assert from 'node:assert/strict'
import test from 'node:test'

import { readUoaGuestStanding } from '../src/uoa-guest-standing.js'

const guestOrg = (overrides: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) => ({
  org: {
    org_id: 'uoa-org',
    org_role: 'guest',
    teams: ['uoa-team-a'],
    team_roles: { 'uoa-team-a': 'guest' },
    team_directory: [{
      teamId: 'uoa-team-a',
      orgId: 'uoa-org',
      role: 'guest',
      guestInvitation: { inviteId: 'invite-1', clientReference: 'ref-1' },
      ...entry,
    }],
    ...overrides,
  },
})

test('reads the standing UOA reports for the exact guest team', () => {
  assert.deepEqual(readUoaGuestStanding(guestOrg(), 'uoa-org', 'uoa-team-a'), {
    organizationRole: 'guest',
    standing: { standingId: 'invite-1', clientReference: 'ref-1' },
  })
})

test('a full member of another team in the organisation can still be a guest here', () => {
  const payload = guestOrg({
    org_role: 'member',
    teams: ['uoa-team-a', 'uoa-team-b'],
    team_roles: { 'uoa-team-a': 'guest', 'uoa-team-b': 'member' },
  })
  assert.equal(readUoaGuestStanding(payload, 'uoa-org', 'uoa-team-a')?.organizationRole, 'member')
  // The full team is not a guest standing.
  assert.equal(readUoaGuestStanding(payload, 'uoa-org', 'uoa-team-b'), null)
})

test('an invitation from outside Nessie has no reference but is still a standing', () => {
  const payload = guestOrg({}, { guestInvitation: { inviteId: 'invite-2', clientReference: null } })
  assert.deepEqual(readUoaGuestStanding(payload, 'uoa-org', 'uoa-team-a')?.standing,
    { standingId: 'invite-2', clientReference: null })
})

test('every fact must agree before the standing is read', () => {
  const cases: Array<[string, unknown]> = [
    ['no org', {}],
    ['another organisation', guestOrg({ org_id: 'uoa-other' })],
    ['an unknown organisation role', guestOrg({ org_role: 'superuser' })],
    ['the team is not listed', guestOrg({ teams: [] })],
    ['the team role is full', guestOrg({ team_roles: { 'uoa-team-a': 'member' } })],
    ['the team role is missing', guestOrg({ team_roles: {} })],
    ['no directory entry', guestOrg({ team_directory: [] })],
    ['the directory names a full role', guestOrg({}, { role: 'member' })],
    ['the directory entry is in another organisation', guestOrg({}, { orgId: 'uoa-other' })],
    ['no accepted invitation', guestOrg({}, { guestInvitation: null })],
    ['an empty invitation id', guestOrg({}, { guestInvitation: { inviteId: '  ', clientReference: 'ref-1' } })],
  ]
  for (const [name, payload] of cases) {
    assert.equal(readUoaGuestStanding(payload, 'uoa-org', 'uoa-team-a'), null, name)
  }
})

test('an inherited property never stands in for a team role', () => {
  const teamRoles = Object.create({ 'uoa-team-a': 'guest' }) as Record<string, unknown>
  assert.equal(readUoaGuestStanding(guestOrg({ team_roles: teamRoles }), 'uoa-org', 'uoa-team-a'), null)
})
