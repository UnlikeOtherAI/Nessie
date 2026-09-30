import assert from 'node:assert/strict'
import test from 'node:test'

import { requireAdmittedTeamScope, visibleUserAlertWhere } from '@nessie/db'
import { currentTeamAuthority, freshTeamAuthority, runWithCurrentTeamNotificationRecipient,
  recheckCurrentTeamNotificationRecipient,
  type CurrentTeamNotificationRecipient } from '@nessie/runtime'

import { notificationRecipientFixture } from './helpers/notification-recipient-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('notification content uses only the original AUTH212 recipient and original author in PostgreSQL', async (t) => {
  const f = await notificationRecipientFixture()
  const ownPrivate = await f.fixture.agent.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
    isolationState: 'active', visibility: 'private', ownerUserId: f.recipient.userId,
    name: 'ORIGINAL-RECIPIENT-PRIVATE-SENTINEL' } })
  const capture = async (): Promise<CurrentTeamNotificationRecipient> => {
    const projection = await f.run(() => f.relay.readCurrentTeamNotificationRecipient(f.recipient.userId))
    assert.ok(projection, 'A genuinely registered current recipient is required for the positive proof.')
    return projection
  }
  try {
    await t.test('recipient frame reads its own private row and fresh admin role; the author owner cannot', async () => {
      const projection = await capture()
      assert.deepEqual(Reflect.ownKeys(projection).sort(), ['authority', 'preferences', 'scope'])
      await f.run(async () => {
        await assert.rejects(recheckCurrentTeamNotificationRecipient())
        assert.equal((await freshTeamAuthority()).organizationRole, 'owner')
        assert.equal(await f.db.agent.findUnique({ where: { id: ownPrivate.id } }), null)
        const value = await runWithCurrentTeamNotificationRecipient(projection, async (current) => {
          await recheckCurrentTeamNotificationRecipient()
          assert.equal(requireAdmittedTeamScope().principalId, f.recipient.userId)
          assert.equal(currentTeamAuthority()!.scope.authorityRef, f.recipient.sid)
          assert.equal((await freshTeamAuthority()).organizationRole, 'admin')
          assert.equal(current.authority.uoaOrganizationRole, 'admin')
          assert.doesNotThrow(() => visibleUserAlertWhere({ organizationId: f.org.id,
            userId: f.recipient.userId, authority: current.authority }))
          return (await f.db.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })).name
        })
        assert.equal(value, ownPrivate.name)
        await assert.rejects(recheckCurrentTeamNotificationRecipient())
        assert.equal(requireAdmittedTeamScope().principalId, f.author.userId)
      })
    })
    await t.test('a copied projection cannot enter the callback', async () => {
      const projection = await capture()
      let entered = false
      await assert.rejects(() => f.run(() => runWithCurrentTeamNotificationRecipient({ ...projection }, async () => {
        entered = true
      })))
      assert.equal(entered, false)
    })
    await t.test('a genuine different author cannot adopt the original recipient projection', async () => {
      const projection = await capture(), other = await f.establish('other-author')
      await assert.rejects(() => f.runAs(other, () => runWithCurrentTeamNotificationRecipient(projection, async () => {
        assert.fail('A different original author cannot enter this recipient frame.')
      })))
    })
    await t.test('same-organisation sibling registration confers no current Team recipient grant', async () => {
      const sibling = await f.establish('sibling', f.teams[1]!)
      await f.register(sibling)
      assert.equal(await f.run(() => f.relay.readCurrentTeamNotificationRecipient(sibling.userId)), null)
    })
    await t.test('recipient role is independently refreshed and a role change after body prevents disclosure', async () => {
      const projection = await capture()
      f.setRecipientRole('member')
      await assert.rejects(() => f.run(() => runWithCurrentTeamNotificationRecipient(projection, async () => {
        assert.fail('A role change cannot adopt an earlier registered recipient projection.')
      })))
      const memberProjection = await capture()
      await f.run(() => runWithCurrentTeamNotificationRecipient(memberProjection, async (current) => {
        assert.equal(current.authority.uoaOrganizationRole, 'member')
        assert.equal((await freshTeamAuthority()).organizationRole, 'member')
      }))
      await assert.rejects(() => f.run(() => runWithCurrentTeamNotificationRecipient(memberProjection, async () => {
        f.setRecipientRole('admin')
        return 'HELD-RECIPIENT-ROLE-SENTINEL'
      })))
    })
    await t.test('an original recipient SID never follows its explicitly registered successor', async () => {
      const original = await capture()
      const successor = await f.establish('successor', f.teams[0]!, f.recipient.user)
      await f.register(successor)
      await f.fixture.authSession.update({ where: { id: f.recipient.sid }, data: { revokedAt: new Date() } })
      await assert.rejects(() => f.run(() => runWithCurrentTeamNotificationRecipient(original, async () => {
        assert.fail('The original recipient cannot borrow the successor SID.')
      })))
      const replacement = await capture()
      assert.equal(replacement.scope.authorityRef, successor.sid)
      await f.run(() => runWithCurrentTeamNotificationRecipient(replacement, async (current) => {
        assert.equal(current.scope.authorityRef, successor.sid)
      }))
      await f.fixture.authSession.update({ where: { id: successor.sid }, data: { scopeGeneration: { increment: 1 } } })
      await assert.rejects(() => f.run(() => runWithCurrentTeamNotificationRecipient(replacement, async () => {
        assert.fail('A successor generation cannot replace the captured original generation.')
      })))
    })
    await t.test('author session retirement during an awaited body prevents its late private result', async () => {
      const successor = await f.establish('final-recipient', f.teams[0]!, f.recipient.user)
      await f.register(successor)
      const projection = await capture()
      const entered = deferred(), released = deferred()
      const work = f.run(() => runWithCurrentTeamNotificationRecipient(projection, async () => {
        const held = await f.db.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })
        entered.resolve()
        await released.promise
        return held.name
      }))
      const rejected = assert.rejects(work)
      await entered.promise
      await f.fixture.authSession.update({ where: { id: f.author.sid }, data: { revokedAt: new Date() } })
      released.resolve()
      await rejected
    })
  } finally { await f.close() }
})
