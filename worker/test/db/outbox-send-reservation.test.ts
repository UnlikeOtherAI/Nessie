import assert from 'node:assert/strict'
import { OUTBOX_LIMITS } from '@nessie/schemas'
import { claimOutboxItemForSend, prepareOutboxItems, sendOutboxClaim, settleOutboxSend,
  settleStaleOutboxClaims } from '@nessie/team-admin'
import { outreachWorkerFixture } from './outreach-fixture.js'
import { holdMailboxPreparation } from './send-reservation-barrier.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('Outbox recovery and Send now cannot duplicate a sender held before reservation', async t => {
  const f = await outreachWorkerFixture(t)
  const encryptionSecret = 'outbox-reservation-fixture'
  const endpoint = await f.emailChannel(encryptionSecret)
  const agent = await f.prisma.agent.create({ data: { name: 'Writer', organizationId: f.organization.id } })
  const words = { body: 'Dobrý den, ochutnávka v úterý?', subject: 'Ochutnávka' }
  const prepared = await f.prisma.$transaction(tx => prepareOutboxItems(tx, {
    agentId: agent.id, channel: 'email', endpointId: endpoint.id, organizationId: f.organization.id,
    teamId: f.team.id, messages: [{ ...words, to: { address: 'jana@example.test', name: 'Jana' }, reason: 'A reply' }],
    now: new Date(), request: { title: 'Tasting' }, requestedByUserId: null, runId: null, threadId: null,
  }))
  const id = prepared.created[0]!.id
  const claim = await f.prisma.$transaction(tx => claimOutboxItemForSend(tx, f.scope, id,
    { expectedRevision: 0, message: words }))
  const barrier = holdMailboxPreparation(f.prisma)
  let submissions = 0
  const senders = { authorize: async () => true, sms: null, email: { encryptionSecret,
    threadTokenSecret: 'outbox-reservation-thread', sendMailbox: async () => { submissions += 1 } } }
  const old = sendOutboxClaim(barrier.client, claim, senders)
  try {
    await barrier.wait(old)
    await settleStaleOutboxClaims(f.prisma, new Date(Date.now() + OUTBOX_LIMITS.staleClaimMs + 1000))
    const returned = await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })
    assert.equal(returned.status, 'to_review')
    const replacement = await f.prisma.$transaction(tx => claimOutboxItemForSend(tx, f.scope, id,
      { expectedRevision: returned.revision, message: words }))
    const answer = await sendOutboxClaim(f.prisma, replacement, senders)
    await settleOutboxSend(f.prisma, replacement, answer)
    barrier.release()
    assert.equal((await old).kind, 'refused')
    assert.deepEqual(await settleOutboxSend(f.prisma, claim, await old), { status: 'stale' })
    assert.equal(submissions, 1)
    assert.equal(await f.prisma.commsMessage.count({ where: { clientRequestId: claim.sendKey } }), 0)
    assert.equal((await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })).status, 'sent')
  } finally { barrier.release(); await old }
})
