import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { syncTeamInviteAlerts } from '../src/services/team-invite-alerts.js'
import { currentInvitationMetadata, type CurrentAlertDisplay } from '../src/services/alert-display.js'
import { createOriginalVoiceFixture } from './original-voice-fixture.js'

test('verified invitation attention stays private to the original human and real Team', async (t) => {
  const f = await createOriginalVoiceFixture()
  const invites = [
    { inviteId: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
      teamName: 'Engineering', orgName: 'Inviting organisation', invitedBy: 'Live inviter',
      expiresAt: '2099-01-01T00:00:00.000Z' },
    { inviteId: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), teamName: 'Research' },
  ]
  const input = { organizationId: f.org.id, userId: f.owner.user.id, pendingInvites: invites }
  const ownRows = () => f.run(() => f.prisma.userAlert.findMany({ where: { kind: 'team_invitation',
    organizationId: f.org.id, teamId: f.owner.team.id, userId: f.owner.user.id }, orderBy: { eventKey: 'asc' } }))
  try {
    await t.test('retries retain two rows and persist only stable invitation references', async () => {
      await f.run(() => syncTeamInviteAlerts(f.prisma, input))
      await f.run(() => syncTeamInviteAlerts(f.prisma, input))
      const rows = await ownRows()
      assert.equal(rows.length, 2)
      for (const invite of invites) {
        const row = rows.find((candidate) => candidate.eventKey === `team-invite:${invite.inviteId}`)
        assert.ok(row)
        assert.equal(row.organizationId, f.org.id)
        assert.equal(row.teamId, f.owner.team.id)
        assert.deepEqual(row.metadata, { inviteId: invite.inviteId,
          organizationId: invite.organizationId, teamId: invite.teamId })
      }
      const stable = await f.fixture.user.findUniqueOrThrow({ where: { id: f.owner.user.id } })
      assert.equal(stable.email, null)
      assert.equal(stable.displayName, null)
    })
    await t.test('another Team cannot read or reconcile these private rows', async () => {
      assert.equal(await f.run(() => f.prisma.userAlert.count({ where: {
        userId: f.owner.user.id, kind: 'team_invitation' } }), f.sibling), 0)
      await f.run(() => syncTeamInviteAlerts(f.prisma, {
        organizationId: f.org.id, userId: f.sibling.user.id, pendingInvites: [invites[0]!],
      }), f.sibling)
      await f.run(() => syncTeamInviteAlerts(f.prisma, {
        organizationId: f.org.id, userId: f.sibling.user.id, pendingInvites: [],
      }), f.sibling)
      assert.equal((await ownRows()).length, 2)
    })
    await t.test('renames stay live metadata while verified removal deletes only the vanished reference', async () => {
      await f.run(() => syncTeamInviteAlerts(f.prisma, { ...input,
        pendingInvites: [{ ...invites[0]!, teamName: 'Live renamed Engineering' }] }))
      const rows = await ownRows()
      assert.equal(rows.length, 1)
      assert.deepEqual(rows[0]!.metadata, { inviteId: invites[0]!.inviteId,
        organizationId: invites[0]!.organizationId, teamId: invites[0]!.teamId })
      await f.run(() => syncTeamInviteAlerts(f.prisma, { ...input, pendingInvites: [] }))
      assert.equal((await ownRows()).length, 0)
    })
    await t.test('a different person or missing admission is rejected before mutation', async () => {
      await assert.rejects(f.run(() => syncTeamInviteAlerts(f.prisma, { ...input, userId: f.peer.user.id })))
      await assert.rejects(syncTeamInviteAlerts(f.prisma, input))
    })
    await t.test('an authorized database outage propagates instead of claiming reconciliation', async () => {
      const unavailable = new Proxy(f.prisma, { get(target, property, receiver) {
        if (property === '$transaction') return async () => { throw new Error('database unavailable') }
        return Reflect.get(target, property, receiver)
      } })
      await assert.rejects(f.run(() => syncTeamInviteAlerts(unavailable, input)), /database unavailable/)
    })
    await t.test('the same person’s replacement session cannot keep the retired original source alive', async () => {
      await f.offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.owner.sid])
      await assert.rejects(f.run(() => syncTeamInviteAlerts(f.prisma, input)))
      await f.run(() => syncTeamInviteAlerts(f.prisma, input), f.replacement)
      assert.equal(await f.run(() => f.prisma.userAlert.count({ where: {
        kind: 'team_invitation', userId: f.owner.user.id } }), f.replacement), 2)
    })
  } finally { await f.close() }
})

test('invitation display ignores stored labels and requires every exact live reference', () => {
  const live = { inviteId: 'invite', organizationId: 'external-org', teamId: 'external-team', teamName: 'Live name' }
  const display: CurrentAlertDisplay = { humanNames: new Map(), teamName: null,
    invitations: new Map([[live.inviteId, live]]) }
  assert.equal(currentInvitationMetadata({ ...live, teamName: 'Stored obsolete name' }, display), live)
  assert.equal(currentInvitationMetadata({ ...live, teamId: 'other-team' }, display), null)
  assert.equal(currentInvitationMetadata({ ...live, organizationId: 'other-org' }, display), null)
  assert.equal(currentInvitationMetadata({ inviteId: live.inviteId, teamName: 'Stored name' }, display), null)
  assert.equal(currentInvitationMetadata(live, { ...display, invitations: new Map() }), null)
})
