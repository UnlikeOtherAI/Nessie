import assert from 'node:assert/strict'
import { NEWSLETTER_SEND_FAILURES } from '@nessie/schemas'
import {
  NEWSLETTER_SEND_INTERVAL_MS, addNewsletterSuppression, enqueueNewsletterSend,
  newsletterMessageId, newsletterSkippedEmails,
} from '@nessie/team-admin'
import { NEWSLETTER_BATCH_SIZE } from '../../src/control/newsletter/pacing.js'
import { ACCEPTED, campaignOf, fakeMailbox, people, refused, states, unique, withNewsletter } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('a campaign goes out a batch a job, each recipient once, and ends sent', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(2 * NEWSLETTER_BATCH_SIZE + 5)
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox()

    await fixture.send(id, mailbox)
    assert.equal(mailbox.handedOver.length, NEWSLETTER_BATCH_SIZE, 'one job sends one batch')
    assert.equal(mailbox.state.sessions, 1, 'and signs in once for it')
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.completedAt],
      ['sending', NEWSLETTER_BATCH_SIZE, null])
    const [next] = await fixture.queued(id)
    assert.ok(next, 'the next batch is queued')
    assert.ok(next.dueInMs > NEWSLETTER_SEND_INTERVAL_MS - 30_000 && next.dueInMs <= NEWSLETTER_SEND_INTERVAL_MS,
      `a minute ahead, not at once (${next.dueInMs} ms)`)

    await fixture.send(id, mailbox)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.equal(campaign.status, 'sent')
    assert.ok(campaign.completedAt)
    assert.deepEqual(
      [campaign.recipientCount, campaign.sentCount, campaign.failedCount, campaign.bouncedCount],
      [emails.length, emails.length, 0, 0],
    )
    assert.deepEqual(mailbox.handedOverTo().sort(), emails, 'everybody got it')
    assert.ok(unique(mailbox.handedOverTo()), 'and nobody twice')
    assert.equal(mailbox.state.sessions, 3)

    // Each copy went out under the Message-ID its row carries, which a bounce will name.
    const rows = await fixture.recipients(id)
    for (const email of mailbox.handedOver) {
      const row = rows.get(email.to[0] ?? '')
      assert.ok(row?.sentAt)
      assert.equal(row.state, 'sent')
      assert.equal(row.messageId, newsletterMessageId(row.activeSendAttemptId!, fixture.address))
      assert.equal(email.messageId, row.messageId)
    }

    // A job that arrives after the end does nothing: it is the claims, not the queue, that send once.
    await fixture.send(id, mailbox)
    assert.equal(mailbox.handedOver.length, emails.length)
    assert.equal(mailbox.state.sessions, 3)
  })
})

runDatabaseTest('two jobs asked for in the same minute are one job', async () => {
  await withNewsletter(async (fixture) => {
    const id = await fixture.campaign(people(1))
    const asked = await Promise.all([1, 2, 3, 4].map(() =>
      enqueueNewsletterSend(fixture.prisma, { campaignId: id, delayMs: 5 * NEWSLETTER_SEND_INTERVAL_MS })))
    const made = asked.filter(Boolean).length
    // Four replicas asking together queue it once — or once each side of a minute that turned between them.
    assert.ok(made >= 1 && made <= 2, `${made} jobs for four askers`)
    assert.equal((await fixture.queued(id)).length, made)
  })
})

runDatabaseTest('an address that joined the skip list after admission is not written to', async () => {
  await withNewsletter(async (fixture) => {
    const emails = ['left-list@example.com', 'left-all@example.com', 'bounced@example.com',
      'left-other@example.com', 'stayed@example.com']
    const id = await fixture.campaign(emails)
    const other = await fixture.prisma.commsContactList.create({
      data: { name: 'Wholesale', organizationId: fixture.organizationId, teamId: fixture.teamId },
    })
    const scope = { organizationId: fixture.organizationId, teamId: fixture.teamId }
    // Between Schedule and the send, three people left and one address died.
    await addNewsletterSuppression(fixture.prisma, {
      ...scope, email: 'left-list@example.com', kind: 'unsubscribed', listId: fixture.listId,
    })
    await addNewsletterSuppression(fixture.prisma, {
      ...scope, email: 'Left-All@Example.com', kind: 'unsubscribed', listId: null,
    })
    await addNewsletterSuppression(fixture.prisma, {
      ...scope, email: 'bounced@example.com', kind: 'bounced', listId: null,
    })
    await addNewsletterSuppression(fixture.prisma, {
      ...scope, email: 'left-other@example.com', kind: 'unsubscribed', listId: other.id,
    })

    const mailbox = fakeMailbox()
    await fixture.send(id, mailbox)

    assert.deepEqual(mailbox.asked.sort(), ['left-other@example.com', 'stayed@example.com'],
      'leaving another list is not leaving this one')
    assert.deepEqual(await states(fixture, id), { 'left-other@example.com': 'sent', 'stayed@example.com': 'sent' },
      'the three are no longer recipients at all')
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual(
      [campaign.status, campaign.recipientCount, campaign.sentCount, campaign.failedCount, campaign.bouncedCount],
      ['sent', 2, 2, 0, 0],
      'so nobody who left is counted as sent to, failed or delivered',
    )
    assert.deepEqual((campaign.audienceProgress as { skipped: Record<string, number> }).skipped,
      { bounced: 0, duplicate: 0, noEmail: 0, unreadable: 0, unsubscribed: 0 },
      'what admission recorded is not rewritten while the campaign is sending')
  })
})

runDatabaseTest('a dead address bounces and joins the skip list, a full mailbox fails softly, and the batch goes on', async () => {
  await withNewsletter(async (fixture) => {
    const emails = ['ada@example.com', 'gone@example.com', 'full@example.com', 'zed@example.com']
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox((email) => email.startsWith('gone')
      ? refused('rcpt', '550 5.1.1 The email account that you tried to reach does not exist')
      : email.startsWith('full') ? refused('rcpt', '552 5.2.2 Mailbox full') : ACCEPTED)

    await fixture.send(id, mailbox)

    assert.deepEqual(mailbox.handedOverTo().sort(), ['ada@example.com', 'zed@example.com'])
    assert.equal(mailbox.asked.length, 4, 'the refusals did not stop the batch')
    const rows = await fixture.recipients(id)
    const gone = rows.get('gone@example.com')
    assert.deepEqual([gone?.state, gone?.bounce, gone?.failure],
      ['bounced', 'hard', '550 5.1.1 The email account that you tried to reach does not exist'])
    // The full mailbox never took it: not sent, marked soft, and not skipped.
    const full = rows.get('full@example.com')
    assert.deepEqual([full?.state, full?.bounce, full?.failure], ['failed', 'soft', '552 5.2.2 Mailbox full'])

    const campaign = await campaignOf(fixture, id)
    // A hard bounce counts as sent and bounced, so delivered (sent less bounced) is the two who got it.
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.bouncedCount, campaign.failedCount],
      ['sent', 3, 1, 1])

    const skipped = await newsletterSkippedEmails(fixture.prisma, {
      emails, listId: fixture.listId, teamId: fixture.teamId,
    })
    assert.deepEqual([...skipped], [['gone@example.com', 'bounced']], 'only the dead address is skipped from now on')
    const suppression = await fixture.prisma.newsletterSuppression.findFirstOrThrow({
      where: { email: 'gone@example.com', teamId: fixture.teamId },
    })
    assert.deepEqual(
      [suppression.kind, suppression.scopeKey, suppression.campaignId, suppression.providerRecordId],
      ['bounced', 'all', id, 'record-gone@example.com'],
    )

    // The team's next campaign does not write to it.
    const nextId = await fixture.campaign(emails)
    const again = fakeMailbox()
    await fixture.send(nextId, again)
    assert.ok(!again.asked.includes('gone@example.com'))
    assert.equal(again.handedOver.length, 3)
  })
})

runDatabaseTest('an address no message can be written to is failed in words the admin has', async () => {
  await withNewsletter(async (fixture) => {
    const id = await fixture.campaign(['ada@example.com', 'not an address'])
    const mailbox = fakeMailbox((email) =>
      email.includes(' ') ? { error: new Error('To must be a bare email address'), outcome: 'invalid' } : ACCEPTED)
    await fixture.send(id, mailbox)
    const row = (await fixture.recipients(id)).get('not an address')
    assert.deepEqual([row?.state, row?.failure], ['failed', NEWSLETTER_SEND_FAILURES.addressInvalid])
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 1, 1])
  })
})
