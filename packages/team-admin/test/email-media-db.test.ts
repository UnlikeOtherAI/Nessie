import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { claimScheduledOutboxSend, scheduleOutboxItem, sendOutboxClaim, settleOutboxSend,
  settleStaleOutboxClaims } from '../src/outbox/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('an old worker cannot claim scheduled rich email, and a missing picture returns it to review',
  async (t) => {
    const { outboxFixture } = await import('./outbox-fixture.js')
    const fixture = await outboxFixture(t)
    const { prisma, prepare, capture, actor, scope } = fixture
    const body = `![Receipt](/api/attachments/${randomUUID()})`
    const words = { body, subject: 'Receipt' }
    const makeSchedule = async (address: string) => {
      const prepared = await prepare([fixture.message(address, words)])
      const id = prepared.created[0]!.id
      const now = new Date('2026-11-21T10:00:00Z')
      const sendAt = new Date('2026-11-21T10:30:00Z')
      const { scheduleId } = await prisma.$transaction((tx) => scheduleOutboxItem(tx, scope(), id,
        { actor, expectedRevision: 0, message: words, now, sendAt }, capture))
      return { itemId: id, scheduleId, now: sendAt }
    }
    const job = await makeSchedule('example@example.test')
    const oldKey = randomUUID()
    await assert.rejects(prisma.outboxItem.update({ where: { id: job.itemId }, data: {
      status: 'sending', claimedAt: job.now, sendKey: oldKey, emailAddressingClaimKey: oldKey,
      sendingByUserId: scope().userId,
    } }), /outbox_email_media_claim/)
    const claim = await prisma.$transaction((tx) => claimScheduledOutboxSend(tx, job))
    assert.ok(claim)
    const answer = await sendOutboxClaim(prisma, claim, { authorize: async () => true, email: null, sms: null })
    assert.equal(answer.kind, 'refused')
    assert.deepEqual(await settleOutboxSend(prisma, claim, answer, job.now), { status: 'to_review', failure: 'media' })
    const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id: job.itemId } })
    assert.equal(row.status, 'to_review')
    assert.equal(row.failureCode, 'media')
    assert.equal(row.sendKey, null)

    const document = await makeSchedule('document@example.test')
    const referenceBody = `[Receipt][r]\n\n[r]: /documents/${randomUUID()}/${randomUUID()}`
    await prisma.outboxItem.update({ where: { id: document.itemId },
      data: { body: referenceBody, emailMediaRequired: false } })
    await assert.rejects(prisma.outboxItem.update({ where: { id: document.itemId }, data: {
      status: 'sending', claimedAt: document.now, sendKey: oldKey, emailAddressingClaimKey: oldKey,
      sendingByUserId: scope().userId,
    } }), /outbox_email_media_claim/)

    const stale = await makeSchedule('stale@example.test')
    assert.ok(await prisma.$transaction((tx) => claimScheduledOutboxSend(tx, stale)))
    await settleStaleOutboxClaims(prisma, new Date('2026-11-21T11:30:00Z'))
    const recovered = await prisma.outboxItem.findUniqueOrThrow({ where: { id: stale.itemId } })
    assert.equal(recovered.status, 'to_review')
    assert.equal(recovered.failureCode, 'media')
  })
