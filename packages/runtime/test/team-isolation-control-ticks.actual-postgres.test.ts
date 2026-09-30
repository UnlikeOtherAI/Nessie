import assert from 'node:assert/strict'
import test from 'node:test'

import { currentAdmittedTeamScope } from '@nessie/db'

import { dispatchQueue } from '../src/worker-dispatch-state.js'
import { currentTeamAuthority } from '../src/team-authority-context.js'
import { withQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('actual control cadence leases remain bound to the original boot and fenced tick', async (t) => {
  await withQueueTeamFixture(async (f) => {
    const first = await f.createDispatch()
    const second = await f.createDispatch()
    const a = dispatchQueue(first)
    const b = dispatchQueue(second)
    await t.test('a live original lease renews; copied or other-runtime references cannot run or settle', async () => {
      const claim = await a.claimTick('core_code_descriptor_seed')
      assert.ok(claim)
      const original = await f.inspectOwnedControlTick(claim)
      assert.equal(await a.validateTick(claim), true)
      assert.equal(await a.renewTick(claim), true)
      const renewed = await f.inspectOwnedControlTick(claim)
      assert.ok(renewed.lease_expires_at.getTime() >= original.lease_expires_at.getTime())
      assert.equal(await a.renewTick({ ...claim }), false)
      assert.equal(await b.renewTick(claim), false)
      assert.equal(await b.settleTick(claim), false)
      await assert.rejects(() => b.runTick(claim, async () => undefined))
      await f.run(() => a.runTick(claim, async () => {
        assert.equal(currentTeamAuthority(), undefined)
        assert.equal(currentAdmittedTeamScope(), undefined)
        await assert.rejects(async () => f.db.message.findMany())
      }))
      assert.equal(await a.settleTick(claim), true)
      assert.ok((await f.inspectOwnedControlTick(claim)).settled_at)
      assert.equal(await a.validateTick(claim), false)
      assert.equal(await a.renewTick(claim), false)
      assert.equal(await a.settleTick(claim), false)
      await assert.rejects(() => a.runTick(claim, async () => undefined))
    })
    await t.test('expired same-cadence work is reclaimed with a different original boot, fence and nonce', async () => {
      const old = await a.claimTick('registry_sync')
      assert.ok(old)
      assert.equal(await b.claimTick('registry_sync'), null)
      await f.expireOwnedControlTick(old)
      const successor = await b.claimTick('registry_sync')
      assert.ok(successor)
      assert.notEqual(successor.fence, old.fence)
      assert.notEqual(successor.nonce, old.nonce)
      assert.notEqual(successor.workerBootId, old.workerBootId)
      await f.inspectOwnedControlTick(successor)
      assert.equal(await a.renewTick(old), false)
      assert.equal(await a.settleTick(old), false)
      await assert.rejects(() => a.runTick(old, async () => undefined))
      assert.equal(await b.validateTick(successor), true)
      assert.equal(await b.settleTick(successor), true)
    })
    await t.test('loss during an await and an aborted original handler invalidate later continuation', async () => {
      const claim = await a.claimTick('deepsignal_key_separation')
      assert.ok(claim)
      await assert.rejects(() => a.runTick(claim, async () => { await f.expireOwnedControlTick(claim) }))
      assert.equal(await a.renewTick(claim), false)
      const next = await b.claimTick('deepsignal_key_separation')
      assert.ok(next)
      const abort = new AbortController()
      await assert.rejects(() => b.runTick(next, async () => { abort.abort() }, abort.signal))
      assert.equal(await b.renewTick(next), false)
      assert.equal(await b.settleTick(next), true)
    })
    await t.test('closing the original runtime invalidates its outstanding tick rather than another boot taking it', async () => {
      const claim = await a.claimTick('membership_domain_revalidate')
      assert.ok(claim)
      await first.close()
      assert.equal(await a.validateTick(claim), false)
      assert.equal(await a.renewTick(claim), false)
      assert.equal(await a.settleTick(claim), false)
      await assert.rejects(() => a.runTick(claim, async () => undefined))
      await assert.rejects(() => b.runTick(claim, async () => undefined))
    })
  })
})
