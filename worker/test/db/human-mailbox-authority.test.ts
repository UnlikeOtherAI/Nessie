import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { recordManualStartDelivery as persistDelivery } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { recordManualStartDelivery } from '@nessie/team-admin'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { drainPendingThreadMessages } from '../../src/run/thread-serialization.js'
import { runDatabaseTest } from './support.js'
import { seedTeam, cleanup, queueMail, peerIdentity, realtime } from './mailbox-serialization-fixture.js'

runDatabaseTest('human mailbox receipt survives immediate dispatch and deferred drain', async t => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const identity = peerIdentity(seed, 'requester-one')
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorId: seed.requesterId, actorType: 'user' },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  })
  const action = { kind: 'mailbox_dispatch', subjectId: randomUUID(), actionKey: randomUUID() }
  const persist = (source: typeof actor, input: typeof action & { binding?: { uoaSubject: string } } = action) =>
    prisma.$transaction(tx => persistDelivery(tx, source, { agentId: seed.toAgentId }, input))
  const refused = { code: 'MANUAL_START_AUTHORITY_REQUIRED' }
  await assert.rejects(persist({ ...actor, actionContext: { requestId: randomUUID() } }), refused)
  await assert.rejects(persist({ ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...identity, assuranceCredentialId: randomUUID() } } }), refused)
  await assert.rejects(persist(actor, { ...action, binding: { uoaSubject: randomUUID() } }), refused)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: seed.toAgentId } } }), 0)
  const sender = await seed.authority.prepare(actor)
  const dispatch = async () => {
    const id = randomUUID()
    const receipt = await prisma.$transaction(async tx => {
      const proof = await recordManualStartDelivery(tx, sender, { agentId: seed.toAgentId }, {
        kind: 'mailbox_dispatch', subjectId: id, actionKey: id,
        binding: { channelId: seed.channelId, threadId: seed.threadId },
      })
      await tx.agentMailboxMessage.create({ data: {
        id, organizationId: seed.organizationId, creationTeamId: seed.teamId,
        actorType: 'user', actorId: seed.requesterId, uoaIdentity: identity, toAgentId: seed.toAgentId,
        channelId: seed.channelId, threadId: seed.threadId, triggerDeliveryId: proof.triggerDeliveryId,
        body: 'Start work', visibleAt: new Date(0),
      } })
      return proof
    })
    assert.equal(await dispatchNextMailboxMessage(prisma, realtime, seed.authority.admission, id), true)
    return receipt.triggerDeliveryId
  }

  const first = await dispatch()
  const occurrence = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: first } })
  assert.equal((occurrence.payload as { uoaSubject: string }).uoaSubject, identity.subject)
  const run = await prisma.run.findUniqueOrThrow({ where: { triggerDeliveryId: first } })
  const second = await dispatch()
  await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { triggerDeliveryId: second } })
  await prisma.run.update({ where: { id: run.id }, data: { status: 'completed', finishedAt: new Date() } })
  const drained = await drainPendingThreadMessages(prisma, { agentId: seed.toAgentId, threadId: seed.threadId })
  assert.ok(drained)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: drained } })).triggerDeliveryId, second)
  const delivered = occurrence.payload as { kind: string; subjectId: string }
  const replay = { kind: delivered.kind, subjectId: delivered.subjectId, actionKey: delivered.subjectId }
  assert.deepEqual(await persist(actor, replay),
    { triggerId: occurrence.triggerId, triggerDeliveryId: first, replay: true })
  const before = await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: seed.toAgentId } } })
  await prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(persist(actor, replay), refused)
  await assert.rejects(dispatch, { code: 'MANUAL_START_AUTHORITY_REQUIRED' })
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: seed.toAgentId } } }), before)
})

runDatabaseTest('a scoped mailbox retry retains original proof, payload and retry budget on refusal or outage', async t => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const proof = { ...peerIdentity(seed, 'requester-one'), assuranceCredentialId: randomUUID() }
  const mail = await queueMail(prisma, seed, 'preserve this queued work', 1, [], [], undefined, proof)
  const other = await queueMail(prisma, seed, 'another independent queued item', 1)
  for (const status of ['denied', 'unavailable'] as const) {
    const decision = status === 'denied' ? { status, interactionRequired: true } : { status }
    const admission = Object.assign(async () => decision, { prepare: async (scope: { uoaIdentity?: unknown }) => {
      assert.deepEqual(scope.uoaIdentity, proof)
      return { decision }
    }, consume: async () => decision }) as HumanAuthorityAdmission
    await prisma.agentMailboxMessage.update({ where: { id: mail.id }, data: { visibleAt: new Date(0) } })
    assert.equal(await dispatchNextMailboxMessage(prisma, realtime, admission, mail.id), true)
    const queued = await prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: mail.id } })
    assert.equal(queued.status, 'queued')
    assert.equal(queued.attempts, 0)
    assert.equal(queued.claimedAt, null)
    assert.equal(queued.deliveredAt, null)
    assert.equal(queued.body, 'preserve this queued work')
    assert.deepEqual(queued.uoaIdentity, proof)
    assert.ok(queued.visibleAt > new Date())
    assert.equal(await prisma.run.count({ where: { threadId: seed.threadId } }), 0)
    assert.equal(await prisma.message.count({ where: { threadId: seed.threadId } }), 0)
    const untouched = await prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: other.id } })
    assert.equal(untouched.status, 'queued')
    assert.equal(untouched.attempts, 0)
  }
})
