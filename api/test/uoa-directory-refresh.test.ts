import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { clearUoaTeamDirectoryCache, readUoaTeamDirectory, rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'
import { clearUoaDirectoryRefreshState, refreshStaleUoaTeamDirectory } from '../src/services/uoa-directory-refresh.js'
import { syncTeamInviteAlerts } from '../src/services/team-invite-alerts.js'
import type { UoaTeamDirectory } from '../src/services/uoa-team-directory.js'
import { createOriginalVoiceFixture } from './original-voice-fixture.js'

test('directory freshness retains its original native human through provider reads and invitation reconciliation', async (t) => {
  const f = await createOriginalVoiceFixture()
  const identity = f.owner.authority.uoaIdentity
  assert.ok(identity && f.settings)
  const invitation = { inviteId: randomUUID(), orgId: randomUUID(), teamId: randomUUID(),
    teamName: 'Inviting Team', orgName: 'Inviting organisation', invitedBy: 'Live inviter',
    expiresAt: '2099-01-01T00:00:00.000Z' }
  const pendingInvite = { ...invitation, organizationId: invitation.orgId }
  const org = { org_id: identity.organizationId, team_directory: [{ orgId: identity.organizationId,
    teamId: identity.teamId, name: 'Current Team', orgName: 'Current organisation' }],
  pending_invites: [invitation] }
  const stale: UoaTeamDirectory = { entries: [{ organizationId: identity.organizationId,
    teamId: identity.teamId, label: 'Old Team label' }], pendingInvites: undefined }
  const input = { organizationId: f.org.id, userId: f.owner.user.id, identity }
  const defaults = { settings: f.settings, resolveHost: async () => ['93.184.216.34'] }
  const reset = () => {
    clearUoaDirectoryRefreshState()
    clearUoaTeamDirectoryCache()
    rememberUoaTeamDirectory(input.userId, stale, Date.now() - 61_000)
  }
  const rows = (actor = f.owner) => f.run(() => f.prisma.userAlert.findMany({
    where: { organizationId: f.org.id, teamId: f.owner.team.id, userId: input.userId, kind: 'team_invitation' },
  }), actor)
  const seedAttention = () => f.run(() => syncTeamInviteAlerts(f.prisma, { ...input, pendingInvites: [pendingInvite] }))
  const check = (name: string, body: () => Promise<void>) => t.test(name, async () => { reset(); await body() })
  try {
    await check('a stale copy refreshes once, then a fresh copy opens no directory request', async () => {
      let calls = 0
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
        fetchImpl: async (url) => { assert.equal(new URL(String(url)).pathname, '/org/me'); calls++
          return Response.json({ org }) },
      }))
      assert.equal(calls, 1)
      assert.equal(readUoaTeamDirectory(input.userId)?.entries[0]?.label, 'Current Team')
      assert.equal(readUoaTeamDirectory(input.userId)?.pendingInvites?.[0]?.teamName, invitation.teamName)
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
        fetchImpl: async () => { throw new Error('A fresh directory must not reach UOA.') },
      }))
      assert.equal(calls, 1)
    })
    await check('a cross-organisation invite persists only stable references in the current original Team', async () => {
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input,
        { ...defaults, fetchImpl: async () => Response.json({ org }) }))
      const alerts = await rows()
      assert.equal(alerts.length, 1)
      assert.deepEqual(alerts[0]!.metadata, { inviteId: invitation.inviteId,
        organizationId: invitation.orgId, teamId: invitation.teamId })
      assert.equal(alerts[0]!.organizationId, f.org.id)
      assert.equal(alerts[0]!.teamId, f.owner.team.id)
    })
    await check('an invite with no organisation name is still parsed and filed', async () => {
      const minimal = { inviteId: invitation.inviteId, orgId: invitation.orgId,
        teamId: invitation.teamId, teamName: invitation.teamName }
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input,
        { ...defaults, fetchImpl: async () => Response.json({ org: { ...org, pending_invites: [minimal] } }) }))
      assert.deepEqual(readUoaTeamDirectory(input.userId)?.pendingInvites, [{ inviteId: invitation.inviteId,
        organizationId: invitation.orgId, teamId: invitation.teamId, teamName: invitation.teamName }])
      assert.deepEqual((await rows())[0]!.metadata, { inviteId: invitation.inviteId,
        organizationId: invitation.orgId, teamId: invitation.teamId })
    })
    await check('an unavailable UOA read keeps the cached directory and durable attention unchanged', async () => {
      await seedAttention()
      const before = await rows()
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input,
        { ...defaults, fetchImpl: async () => Response.json({ code: 'UNAVAILABLE' }, { status: 503 }) }))
      assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
      assert.deepEqual(await rows(), before)
    })
    await check('a body without organisation context is a failed read rather than an empty list', async () => {
      await seedAttention()
      const before = await rows()
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input,
        { ...defaults, fetchImpl: async () => Response.json({ ok: true }) }))
      assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
      assert.deepEqual(await rows(), before)
    })
    await check('overlapping callers all await the one original directory request', async () => {
      let calls = 0, completed = 0
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      const pending = Array.from({ length: 5 }, () => f.run(async () => {
        await refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults, fetchImpl: async () => {
          calls++; await gate; return Response.json({ org })
        } })
        completed++
      }))
      for (let attempt = 0; calls === 0 && attempt < 200; attempt++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 5))
      }
      try { assert.equal(calls, 1); assert.equal(completed, 0) } finally {
        release()
        await Promise.all(pending)
      }
      assert.equal(calls, 1)
      assert.equal(completed, 5)
    })
    await check('failed reads observe an attempt cooldown across sequential calls', async () => {
      let calls = 0
      const deps = { ...defaults, fetchImpl: async () => { calls++
        return Response.json({ code: 'UNAVAILABLE' }, { status: 503 }) } }
      for (let index = 0; index < 3; index++) await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, deps))
      assert.equal(calls, 1)
      assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, { ...input, now: Date.now() + 61_000 }, deps))
      assert.equal(calls, 2)
    })
    await check('a refused assertion is suppressed until another verified directory is written', async () => {
      for (const status of [401, 403]) {
        reset()
        let calls = 0
        const deps = { ...defaults, fetchImpl: async () => { calls++
          return Response.json({ code: 'ACCESS_DENIED' }, { status }) } }
        await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, deps))
        for (const delay of [61_000, 20 * 60_000]) {
          await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, { ...input, now: Date.now() + delay }, deps))
        }
        assert.equal(calls, 1)
        assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
        rememberUoaTeamDirectory(input.userId, stale, Date.now() - 61_000)
        await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, deps))
        assert.equal(calls, 2)
      }
    })
    await check('missing or malformed invitation lists reconcile none; a verified empty list removes own refs', async () => {
      await seedAttention()
      for (const pendingInvites of [undefined, { inviteId: 'not-a-list' }, [{ inviteId: 'incomplete' }]]) {
        reset()
        const before = await rows()
        await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
          fetchImpl: async () => Response.json({ org: { ...org, pending_invites: pendingInvites } }),
        }))
        assert.equal(readUoaTeamDirectory(input.userId)?.entries[0]?.label, 'Current Team')
        assert.equal(readUoaTeamDirectory(input.userId)?.pendingInvites, undefined)
        assert.deepEqual(await rows(), before)
      }
      reset()
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
        fetchImpl: async () => Response.json({ org: { ...org, pending_invites: [] } }),
      }))
      assert.deepEqual(readUoaTeamDirectory(input.userId)?.pendingInvites, [])
      assert.equal((await rows()).length, 0)
    })
    await check('a malformed invite beside a valid one preserves the valid invitation', async () => {
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
        fetchImpl: async () => Response.json({ org: { ...org,
          pending_invites: [{ inviteId: 'incomplete' }, invitation] } }),
      }))
      assert.equal((await rows()).length, 1)
      assert.equal(readUoaTeamDirectory(input.userId)?.pendingInvites?.[0]?.inviteId, invitation.inviteId)
    })
    await check('missing epoch opens no provider request and does not reinterpret stale data', async () => {
      const deps = { ...defaults, fetchImpl: async () => { throw new Error('Missing epochs cannot request UOA.') } }
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma, { ...input, identity: undefined }, deps))
      await f.run(() => refreshStaleUoaTeamDirectory(f.prisma,
        { ...input, identity: { ...identity, tokenVersion: null } }, deps))
      assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
    })
    await check('a wrong person, Team or subject cannot read through this original session', async () => {
      const deps = { ...defaults, fetchImpl: async () => { throw new Error('Unrelated identity cannot request UOA.') } }
      await assert.rejects(f.run(() => refreshStaleUoaTeamDirectory(f.prisma,
        { ...input, userId: f.peer.user.id }, deps)))
      await assert.rejects(f.run(() => refreshStaleUoaTeamDirectory(f.prisma,
        { ...input, identity: { ...identity, teamId: f.sibling.team.externalTeamId! } }, deps)))
      await assert.rejects(f.run(() => refreshStaleUoaTeamDirectory(f.prisma,
        { ...input, identity: { ...identity, subject: f.peer.user.uoaSub! } }, deps)))
    })
    await check('retirement during the provider await cannot publish its answer through a replacement SID', async () => {
      await seedAttention()
      const before = await rows()
      await assert.rejects(f.run(() => refreshStaleUoaTeamDirectory(f.prisma, input, { ...defaults,
        fetchImpl: async () => {
          await f.offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.owner.sid])
          return Response.json({ org })
        },
      })))
      assert.deepEqual(readUoaTeamDirectory(input.userId), stale)
      assert.deepEqual(await rows(f.replacement), before)
    })
  } finally {
    clearUoaDirectoryRefreshState()
    clearUoaTeamDirectoryCache()
    await f.close()
  }
})
