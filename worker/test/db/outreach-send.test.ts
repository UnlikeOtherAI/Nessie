import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import {
  cancelOutreachBatch,
  CustomerProviderError,
  claimOutreachRecipients,
  stampOutreachSendKey,
} from '@nessie/team-admin'

import { enqueueOutreachSend } from '../../src/control/outreach/pacing.js'
import { reviveDueOutreachBatches } from '../../src/control/outreach/revive.js'
import { ACCEPT, outreachWorkerFixture } from './outreach-fixture.js'
import { runDatabaseTest } from './support.js'

const job = (batch: { id: string; epochId: string }) => ({ authorityEpochId: batch.epochId, batchId: batch.id })

runDatabaseTest('marketing re-reads consent after review and never offers a withdrawn recipient', async (t) => {
  const f = await outreachWorkerFixture(t)
  const batch = await f.sendingBatch(f.numbers(2))
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { purpose: 'marketing' } })
  let read = false
  f.consentReader.read = async ({ claims, epoch }) => {
    read = true
    assert.equal(epoch.userId, f.user.id)
    assert.equal(f.offered.length, 0, 'consent is read before any provider call')
    return new Map(claims.map((claim) => [claim.id, { state: claim.address === batch.order[0]
      ? 'declined' as const : 'confirmed' as const, at: null, source: null }]))
  }
  await f.send(job(batch))
  assert.equal(read, true)
  assert.deepEqual(f.offered, batch.order.slice(1))
  assert.deepEqual(Object.values(await f.states(batch.id)), ['skipped:declined', 'sent'])
})

runDatabaseTest('a consent read outage releases claims and the same batch recovers after its pause', async (t) => {
  const f = await outreachWorkerFixture(t)
  const batch = await f.sendingBatch(f.numbers(2))
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { purpose: 'marketing' } })
  f.consentReader.read = async () => { throw new CustomerProviderError('UNAVAILABLE', 'CRM unavailable') }
  await f.send(job(batch))
  assert.deepEqual(f.offered, [])
  assert.deepEqual(Object.values(await f.states(batch.id)), ['pending', 'pending'])
  assert.equal((await f.batchOf(batch.id)).pauseReason, 'senderUnavailable')
  const held = await f.prisma.outreachRecipient.count({ where: { batchId: batch.id,
    OR: [{ claimedAt: { not: null } }, { sendKey: { not: null } }] } })
  assert.equal(held, 0)
  f.consentReader.read = async () => new Map()
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { pausedUntil: new Date(Date.now() - 1000) } })
  await f.send(job(batch))
  assert.deepEqual(f.offered, batch.order)
  assert.equal((await f.batchOf(batch.id)).status, 'sent')
})

runDatabaseTest('every recipient gets one message, linked back to their row, and a second run sends nothing', async (t) => {
  const f = await outreachWorkerFixture(t)
  const batch = await f.sendingBatch(f.numbers(3))
  const people = batch.order

  await f.send(job(batch))
  await f.send(job(batch))

  assert.deepEqual(f.offered, people, 'each number was offered once')
  assert.deepEqual(Object.values(await f.states(batch.id)), ['sent', 'sent', 'sent'])
  const row = await f.batchOf(batch.id)
  assert.deepEqual([row.status, row.sentCount, row.unknownCount], ['sent', 3, 0])
  const linked = await f.prisma.commsMessage.count({ where: { outreachRecipient: { batchId: batch.id } } })
  assert.equal(linked, 3, 'each message names the recipient row it was sent for')
  const merged = await f.prisma.commsMessage.findFirstOrThrow({ where: { outreachRecipient: { batchId: batch.id } } })
  assert.match(merged.body, /^Ahoj .+, v sobotu máme zavřeno\.$/u, 'the Czech text went with its fields filled')
})

runDatabaseTest("one job sends one minute's pace, and the next minute's job is one job however often it is asked for",
  async (t) => {
    const f = await outreachWorkerFixture(t)
    const batch = await f.sendingBatch(f.numbers(22))
    const people = batch.order

    await f.send(job(batch))
    assert.equal(f.offered.length, 20, 'twenty a minute on SMS')
    assert.equal((await f.batchOf(batch.id)).status, 'sending')
    const prefix = `outreach-send:${batch.id}:${batch.epochId}:`
    const chain = (await f.queued(batch.id)).filter((row) => row.key.startsWith(prefix))
    assert.equal(chain.length, 1, 'the next minute is queued')
    assert.ok((chain[0]?.dueInMs ?? 0) > 30_000, 'a minute out')

    // Replicas and retries asking for the same minute collapse onto that job; a minute boundary may fall between
    // two asks, so the question is asked until two land in the same minute.
    let collapsed = false
    for (let attempt = 0; attempt < 3 && !collapsed; attempt += 1) {
      await enqueueOutreachSend(f.prisma, { ...job(batch), delayMs: 60_000 })
      collapsed = !await enqueueOutreachSend(f.prisma, { ...job(batch), delayMs: 60_000 })
    }
    assert.ok(collapsed, 'a second ask in the same minute adds nothing')

    await f.send(job(batch))
    assert.deepEqual(f.offered, people, 'the last two went the next minute, and nobody twice')
    assert.equal((await f.batchOf(batch.id)).status, 'sent')
  })

runDatabaseTest('a message whose outcome is unknown is never sent again, even from a claim a dead worker left', async (t) => {
  const f = await outreachWorkerFixture(t)
  const batch = await f.sendingBatch(f.numbers(3))
  const people = batch.order
  await f.send(job(batch), (to) => to === people[1] ? { kind: 'unknown' } : { kind: 'sent' })
  await f.send(job(batch))
  assert.deepEqual(f.offered, people)
  assert.deepEqual(Object.values(await f.states(batch.id)), ['sent', 'unknown', 'sent'])
  const row = await f.batchOf(batch.id)
  assert.deepEqual([row.status, row.sentCount, row.unknownCount], ['sent', 2, 1])

  // A worker claimed two rows, stamped the first and handed it to the provider, then died.
  const other = await f.sendingBatch(f.numbers(2))
  const left = other.order
  const claims = await claimOutreachRecipients(f.prisma, { ...job(other), limit: 2 })
  const inFlight = claims.find((claim) => claim.address === left[0])!
  const key = await stampOutreachSendKey(f.prisma, inFlight, other.epochId)
  assert.ok(key)
  const conversation = await f.prisma.commsConversation.create({ data: { organizationId: f.organization.id,
    topic: 'Lost' } })
  await f.prisma.commsMessage.create({ data: { body: 'Ahoj', clientRequestId: key, conversationId: conversation.id,
    deliveryState: 'dispatching', kind: 'outbound', occurredAt: new Date() } })
  await f.prisma.$executeRaw(Prisma.sql`UPDATE outreach_recipients SET claimed_at = claimed_at - interval '5 minutes'
    WHERE batch_id = ${other.id}::uuid AND state = 'sending'`)

  await f.send(job(other))
  assert.deepEqual(await f.states(other.id), { [left[0]!]: 'unknown', [left[1]!]: 'sent' })
  assert.ok(!f.offered.includes(left[0]!), 'the message that may have left was not offered again')
})

runDatabaseTest('no credit pauses the batch for a person, and their Resume sends the rest once under a new epoch',
  async (t) => {
    const f = await outreachWorkerFixture(t)
    const batch = await f.sendingBatch(f.numbers(3))
    const people = batch.order
    let broke = true
    const provider = (to: string) => broke && to === people[1]
      ? { code: 'BILLING_SMS_INSUFFICIENT_CREDITS', kind: 'refused' as const, message: 'failed' as const }
      : { kind: 'sent' as const }

    await f.send(job(batch), provider)
    assert.deepEqual(Object.values(await f.states(batch.id)), ['sent', 'pending', 'pending'])
    let row = await f.batchOf(batch.id)
    assert.deepEqual([row.status, row.pauseReason, row.pausedUntil], ['paused', 'credits', null])
    await f.send(job(batch), provider)
    assert.equal(f.offered.length, 2, 'a credit pause does not end by itself')

    broke = false
    const resumed = await f.resume(batch.id)
    const next = { epochId: resumed.currentAuthorityId!, id: batch.id }
    assert.notEqual(next.epochId, batch.epochId)
    await f.send(job(batch), provider)
    assert.equal(f.offered.length, 2, 'a job of the earlier epoch sends nothing')
    await f.send(job(next), provider)
    assert.deepEqual(f.offered, [people[0], people[1], people[1], people[2]],
      'the refused text was offered again only because nothing left the first time')
    row = await f.batchOf(batch.id)
    assert.deepEqual([row.status, row.sentCount], ['sent', 3])
  })

runDatabaseTest('a sender that cannot send now pauses the batch, and the sweep revives it when the wait is over',
  async (t) => {
    const f = await outreachWorkerFixture(t)
    const batch = await f.sendingBatch(f.numbers(2))
    const people = batch.order
    await f.send(job(batch), () => ({ code: 'REPLY_UNAVAILABLE', kind: 'refused', message: 'none' }))
    assert.deepEqual(Object.values(await f.states(batch.id)), ['pending', 'pending'])
    let row = await f.batchOf(batch.id)
    assert.deepEqual([row.status, row.pauseReason], ['paused', 'senderUnavailable'])
    const ends = (await f.queued(batch.id)).filter((queued) => queued.dueInMs > 9 * 60_000)
    assert.equal(ends.length, 1, 'the job that ends the pause was queued with it')

    await f.send(job(batch))
    assert.equal((await f.batchOf(batch.id)).status, 'paused', 'a job that comes early leaves the pause alone')
    await f.prisma.outreachBatch.update({ where: { id: batch.id },
      data: { pausedUntil: new Date(Date.now() - 1_000) } })
    assert.ok(await reviveDueOutreachBatches(f.prisma) >= 1)
    row = await f.batchOf(batch.id)
    assert.deepEqual([row.status, row.pauseReason, row.pausedUntil], ['sending', null, null])
    assert.ok((await f.queued(batch.id)).some((queued) => queued.key.includes(':revive:')), 'with a job of its own')

    await f.send(job(batch))
    assert.deepEqual(f.offered, [people[0], ...people])
    assert.equal((await f.batchOf(batch.id)).status, 'sent')
  })

runDatabaseTest("three refusals in a row are the provider refusing the sender: the batch waits out a growing pause",
  async (t) => {
    const f = await outreachWorkerFixture(t)
    const batch = await f.sendingBatch(f.numbers(5))
    await f.send(job(batch), () => ({ code: 'PROVIDER_REJECTED', errorCode: 'TWILIO_30007', kind: 'refused',
      message: 'failed' }))
    assert.equal(f.offered.length, 3, 'it stopped asking at the third')
    assert.deepEqual(Object.values(await f.states(batch.id)), ['failed', 'failed', 'failed', 'pending', 'pending'])
    const row = await f.batchOf(batch.id)
    assert.deepEqual([row.status, row.pauseReason, row.failedCount], ['paused', 'providerLimit', 3])
    assert.ok(row.pausedUntil && row.pausedUntil.getTime() - Date.now() > 4 * 60_000, 'five minutes at least')
    const failure = await f.prisma.outreachRecipient.findFirstOrThrow({ where: { batchId: batch.id, state: 'failed' } })
    assert.equal(failure.failure, 'TWILIO_30007', "the provider's own code is the row's")
  })

runDatabaseTest('cancel mid-batch: claims stop at once, the message in flight settles, the rest are skipped', async (t) => {
  const f = await outreachWorkerFixture(t)
  const batch = await f.sendingBatch(f.numbers(4))
  const people = batch.order
  await f.send(job(batch), async (to) => {
    // A person presses Cancel while the second text is with the provider.
    if (to === people[1]) await cancelOutreachBatch(f.prisma, f.scope, batch.id)
    return ACCEPT()
  })
  assert.deepEqual(f.offered, people.slice(0, 2), 'nothing after the cancel was offered')
  assert.deepEqual(Object.values(await f.states(batch.id)),
    ['sent', 'sent', 'skipped:cancelled', 'skipped:cancelled'])
  const row = await f.batchOf(batch.id)
  assert.deepEqual([row.status, row.sentCount, row.skippedCount], ['cancelled', 2, 2])
})

runDatabaseTest('a presser who may no longer send stops the batch for a person, before or between messages', async (t) => {
  const f = await outreachWorkerFixture(t)
  const gone = await f.sendingBatch(f.numbers(2))
  f.standing.status = 'denied'
  await f.send(job(gone))
  assert.deepEqual([f.offered.length, (await f.batchOf(gone.id)).pauseReason], [0, 'authorization'])
  f.standing.status = 'allowed'

  const batch = await f.sendingBatch(f.numbers(3))

  const people = batch.order
  await f.send(job(batch), async (to) => {
    // The person loses the channel while their first text is with the provider.
    if (to === people[0]) await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.sms.id } })
    return ACCEPT()
  })
  await f.send(job(batch))
  assert.deepEqual(f.offered, people.slice(0, 1), 'the grant went with the first message; nobody after it was sent')
  const row = await f.batchOf(batch.id)
  assert.deepEqual([row.status, row.pauseReason], ['paused', 'authorization'])
  assert.deepEqual(Object.values(await f.states(batch.id)), ['sent', 'pending', 'pending'])
})
