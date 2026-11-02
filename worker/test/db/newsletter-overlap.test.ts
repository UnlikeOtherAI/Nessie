import assert from 'node:assert/strict'
import { newsletterMessageId } from '@nessie/team-admin'
import { NEWSLETTER_BATCH_SIZE } from '../../src/control/newsletter/pacing.js'
import type { ClaimedRecipient } from '../../src/control/newsletter/recipients.js'
import { sendNewsletterBatch } from '../../src/control/newsletter/send-batch.js'
import { campaignOf, fakeMailbox, people, unique, withNewsletter } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('two workers on one campaign never hold, or send, the same row', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(NEWSLETTER_BATCH_SIZE + 10)
    const id = await fixture.campaign(emails)
    const before = await fixture.recipients(id)
    const leftClaims: ClaimedRecipient[] = [], rightClaims: ClaimedRecipient[] = []

    // Neither worker can send until both have returned from their actual claim statement.
    let arrived = 0
    let release: () => void = () => undefined
    const bothClaimed = new Promise<void>((resolve) => { release = resolve })
    const gate = async () => {
      arrived += 1
      if (arrived === 2) release()
      await bothClaimed
    }
    const left = fakeMailbox(undefined, gate), right = fakeMailbox(undefined, gate)
    const send = (mailbox: ReturnType<typeof fakeMailbox>, claimed: ClaimedRecipient[]) => {
      const prisma = new Proxy(fixture.prisma, { get(target, property) {
        if (property !== '$queryRaw') return Reflect.get(target, property, target)
        return async (...args: Parameters<typeof target.$queryRaw>) => {
          const result = await target.$queryRaw(...args)
          // Observe the claim receipt's structural field; every SQL call still executes unchanged.
          if (Array.isArray(result) && result.some((row: unknown) =>
            row !== null && typeof row === 'object' && 'triedBefore' in row)) {
            claimed.push(...result as ClaimedRecipient[])
          }
          return result
        }
      } })
      return sendNewsletterBatch({ ...fixture.deps(mailbox), prisma }, { campaignId: id },
        { signal: new AbortController().signal })
    }
    await Promise.all([send(left, leftClaims), send(right, rightClaims)])

    assert.equal(arrived, 2, 'both jobs held a batch at the same time')
    const claimedIds = [...leftClaims, ...rightClaims].map((row) => row.id)
    assert.equal(claimedIds.length, emails.length, 'the two claims exhaust all 30 recipients')
    assert.ok(unique(claimedIds), 'the workers hold disjoint recipient IDs')
    assert.deepEqual(claimedIds.sort(), [...before.values()].map((row) => row.id).sort())
    for (const [mailbox, claimed] of [[left, leftClaims], [right, rightClaims]] as const) {
      assert.ok(claimed.length > 0 && claimed.length <= NEWSLETTER_BATCH_SIZE,
        `each worker holds a positive bounded batch, got ${claimed.length}`)
      assert.deepEqual(mailbox.handedOverTo().sort(), claimed.map((row) => row.email).sort(),
        'each worker sends only and all of its claimed rows once')
      assert.deepEqual(mailbox.handedOver.map((message) => message.messageId).sort(),
        claimed.map((row) => newsletterMessageId(row.attemptId, fixture.address)).sort(),
        'each handed-over message names the recipient ID that worker actually claimed')
    }
    const sent = [...left.handedOverTo(), ...right.handedOverTo()]
    assert.ok(unique(sent), 'no address was handed over twice')
    assert.deepEqual(sent.sort(), emails)
    const rows = await fixture.recipients(id)
    for (const claimed of [...leftClaims, ...rightClaims]) {
      const row = rows.get(claimed.email)
      assert.ok(row)
      assert.equal(row.state, 'sent')
      assert.equal(row.messageId, newsletterMessageId(claimed.attemptId, fixture.address))
    }
    const campaign = await campaignOf(fixture, id)
    assert.equal(campaign.sentCount, emails.length)
  })
})
