import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { runDatabaseTest } from './support.js'
import { seedTeam, cleanup, queueMail, peerIdentity, realtime } from './mailbox-serialization-fixture.js'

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
