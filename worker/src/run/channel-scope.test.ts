import assert from 'node:assert/strict'
import test from 'node:test'
import { channelInTeamWhere } from '@nessie/db'
import { matchesScopeWhere } from './channel-scope.test-support.js'

test('scope fake composes team relations with independent audience and Clients clauses', () => {
  const row = { organizationId: 'org', projectId: 'project', project: { teamId: 'team', teams: [] },
    teamId: 'team', visibility: 'private', members: [{ userId: 'person' }], systemChannelType: null }
  const where = { organizationId: 'org', AND: [channelInTeamWhere('team'), { OR: [
    { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
  ] }], OR: [{ visibility: 'public' }, { members: { some: { userId: 'person' } } }] }
  assert.equal(matchesScopeWhere(row, where), true)
  assert.equal(matchesScopeWhere({ ...row, project: { teamId: 'sibling', teams: [] } }, where), false)
  assert.equal(matchesScopeWhere({ ...row, members: [] }, where), false)
  assert.equal(matchesScopeWhere({ ...row, project: null, projectId: null,
    systemChannelType: 'client_channel' }, where), false)
})

test('scope fake preserves SQL nullable scalar and relation behavior', () => {
  assert.equal(matchesScopeWhere({ systemChannelType: null }, { systemChannelType: { not: 'client_channel' } }), false)
  assert.equal(matchesScopeWhere({ systemChannelType: null }, { systemChannelType: null }), true)
  assert.equal(matchesScopeWhere({ project: null }, { project: { is: { teamId: 'team' } } }), false)
  assert.equal(matchesScopeWhere({ project: null }, { project: { is: null } }), true)
})

test('scope fake refuses unsupported query operators instead of silently widening', () => {
  assert.throws(() => matchesScopeWhere({ id: 'room' }, { id: { contains: 'room' } }), /Unmodelled/)
})
