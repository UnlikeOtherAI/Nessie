import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveLiveEntitlementDecision, resolveLiveEntitlements } from '../src/uoa-live-entitlements.js'
import { liveTeamAdmissionFixtureForSource } from './helpers/live-team-admission-fixture.js'

const noMirror = new Proxy({}, { get: () => {
  throw new Error('Neither stored identity selections nor local membership copies may supply authority.')
} }) as never

test('plain user/org tuples and stored-account opt-ins have no product entitlement', async () => {
  assert.deepEqual(await resolveLiveEntitlements(noMirror, {
    organizationId: 'claimed-org', userId: 'claimed-human', allowStoredIdentity: true,
    uoaIdentity: { organizationId: 'claimed-uoa-org', subject: 'claimed-subject', teamId: 'claimed-team', tokenVersion: 0 },
  }), { kind: 'denied' })
})

test('original UOA admission resolves only its selected real Team despite a sibling administrator role', async () => {
  const f = await liveTeamAdmissionFixtureForSource(true)
  await f.run(async () => {
    const result = await resolveLiveEntitlements(noMirror, f.actor)
    assert.deepEqual(result, { kind: 'uoa', organizationId: f.row.organizationId, teamId: f.row.teamId,
      userId: f.row.principalId, organizationRole: 'owner', teamIds: [f.row.teamId],
      teamRoles: { 'fixture-team-a': 'member' } })
    f.setRole('member')
    const demoted = await resolveLiveEntitlements(noMirror, f.actor)
    assert.equal(demoted.kind === 'uoa' && demoted.organizationRole, 'member')
    assert.equal(f.original.organizationRole, 'owner')
  })
})

test('local management roles come from the same current original AUTH source', async () => {
  const f = await liveTeamAdmissionFixtureForSource()
  await f.run(async () => {
    assert.deepEqual(await resolveLiveEntitlements(noMirror, f.actor), {
      kind: 'local', organizationId: f.row.organizationId, teamId: f.row.teamId,
      userId: f.row.principalId, organizationRole: 'owner',
    })
    f.setRole('member')
    const demoted = await resolveLiveEntitlements(noMirror, f.actor)
    assert.equal(demoted.kind === 'local' && demoted.organizationRole, 'member')
    f.revoke()
    assert.deepEqual(await resolveLiveEntitlements(noMirror, f.actor), { kind: 'denied' })
  })
})

test('wrong organisation/identity and a changed original selection refuse without mirror reads', async () => {
  const f = await liveTeamAdmissionFixtureForSource(true)
  await f.run(async () => {
    assert.deepEqual(await resolveLiveEntitlements(noMirror,
      { ...f.actor, organizationId: 'another-org' }), { kind: 'denied' })
    assert.deepEqual(await resolveLiveEntitlements(noMirror, { ...f.actor,
      uoaIdentity: { ...f.original.uoaIdentity!, subject: 'another-subject' } }), { kind: 'denied' })
    f.switchTeam()
    assert.deepEqual(await resolveLiveEntitlements(noMirror, f.actor), { kind: 'denied' })
  })
})

test('UOA unavailability remains an unavailable decision and never falls back to saved membership', async () => {
  const f = await liveTeamAdmissionFixtureForSource(true)
  await f.run(async () => {
    f.setUnavailable()
    assert.deepEqual(await resolveLiveEntitlementDecision(noMirror, f.actor), { status: 'unavailable' })
    assert.deepEqual(await resolveLiveEntitlements(noMirror, f.actor), { kind: 'denied' })
  })
})
