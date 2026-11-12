import assert from 'node:assert/strict'
import { OUTREACH_LIMITS } from '@nessie/schemas'
import { settleStaleOutreachClaims } from '@nessie/team-admin'
import { createOutreachChannelSend } from '../../src/control/outreach/channel-send.js'
import { outreachWorkerFixture } from './outreach-fixture.js'
import { holdMailboxPreparation } from './send-reservation-barrier.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('outreach recovery retires a key before a delayed sender can reserve it', async t => {
  const f = await outreachWorkerFixture(t)
  const encryptionSecret = 'reservation-fixture-key'
  const endpoint = await f.emailChannel(encryptionSecret)
  const batch = await f.sendingBatch(['jana@example.test'], { endpointId: endpoint.id, subject: 'Sobota' })
  const barrier = holdMailboxPreparation(f.prisma)
  let submissions = 0
  const send = createOutreachChannelSend({ prisma: barrier.client, encryptionSecret,
    threadTokenSecret: 'reservation-thread-key', sendMailbox: async () => { submissions += 1 } })
  const old = f.sendThrough({ batchId: batch.id, authorityEpochId: batch.epochId }, send)
  try {
    await barrier.wait(old)
    const recipient = await f.prisma.outreachRecipient.findFirstOrThrow({ where: { batchId: batch.id } })
    assert.ok(recipient.sendKey)
    assert.equal(await f.prisma.commsMessage.count({ where: { clientRequestId: recipient.sendKey } }), 0)
    // Only this fixture's lease is aged; the normal recovery algorithm makes every state transition.
    await f.prisma.outreachRecipient.update({ where: { id: recipient.id },
      data: { claimedAt: new Date(Date.now() - OUTREACH_LIMITS.staleClaimMs - 1000) } })
    assert.deepEqual(await settleStaleOutreachClaims(f.prisma, batch.id), { released: 1, unknown: 0 })
    // The replacement uses the real channel sender under a newly stamped key.
    await f.sendThrough({ batchId: batch.id, authorityEpochId: batch.epochId }, send)
    barrier.release()
    await old
    assert.equal(submissions, 1)
    assert.equal(await f.prisma.commsMessage.count({ where: { clientRequestId: recipient.sendKey } }), 0)
    const current = await f.prisma.outreachRecipient.findUniqueOrThrow({ where: { id: recipient.id } })
    assert.equal(current.state, 'sent')
    assert.notEqual(current.sendKey, recipient.sendKey)
  } finally { barrier.release(); await old }
})
