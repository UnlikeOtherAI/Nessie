import assert from 'node:assert/strict'

import { Prisma } from '@prisma/client'
import { MailDialError, SmtpError } from '@nessie/agent-mail'
import { QueueRetryAfterError } from '@nessie/runtime'
import { NEWSLETTER_SEND_FAILURES } from '@nessie/schemas'
import {
  NEWSLETTER_SEND_INTERVAL_MS,
  addNewsletterSuppression,
  enqueueNewsletterSend,
  newsletterMessageId,
  newsletterSkippedEmails,
} from '@nessie/team-admin'

import { NEWSLETTER_BATCH_SIZE, NEWSLETTER_MIN_PAUSE_MS } from '../../src/control/newsletter/pacing.js'
import { claimRecipients, settleStaleClaims } from '../../src/control/newsletter/recipients.js'
import { ACCEPTED, fakeMailbox, refused, withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * The newsletter sender against real Postgres: one job is one batch, and
 * every assertion is about this suite's own campaigns.
 */

const people = (count: number, prefix = 'p'): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${String(index + 1).padStart(3, '0')}@example.com`)

const campaignOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })

const states = async (fixture: NewsletterFixture, id: string): Promise<Record<string, string>> =>
  Object.fromEntries([...await fixture.recipients(id)].map(([email, row]) => [email, row.state]))

/** How far ahead of the database's clock the campaign's pause ends. */
const pausedForMs = async (fixture: NewsletterFixture, id: string): Promise<number> => {
  const [row] = await fixture.prisma.$queryRaw<Array<{ ms: number | null }>>(Prisma.sql`
    SELECT (extract(epoch FROM paused_until - now()) * 1000)::float8 AS ms
    FROM newsletter_campaigns WHERE id = ${id}::uuid
  `)
  return row?.ms ?? 0
}

/** The claims a worker left behind long enough ago to be past the horizon. */
const ageClaims = async (fixture: NewsletterFixture, id: string): Promise<void> => {
  await fixture.prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_recipients SET claimed_at = claimed_at - interval '5 minutes'
    WHERE campaign_id = ${id}::uuid AND state = 'sending'
  `)
}

const unique = (values: string[]): boolean => new Set(values).size === values.length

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
      assert.equal(row.messageId, newsletterMessageId(row.id, fixture.address))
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

runDatabaseTest('two workers on one campaign never hold, or send, the same row', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(NEWSLETTER_BATCH_SIZE + 10)
    const id = await fixture.campaign(emails)

    // Both jobs are held where the session opens, which is after each has
    // claimed its batch: neither has sent anything while the other claims.
    let arrived = 0
    let release: () => void = () => undefined
    const bothClaimed = new Promise<void>((resolve) => { release = resolve })
    const gate = async () => {
      arrived += 1
      if (arrived === 2) release()
      await bothClaimed
    }
    const left = fakeMailbox(undefined, gate)
    const right = fakeMailbox(undefined, gate)
    await Promise.all([fixture.send(id, left), fixture.send(id, right)])

    assert.equal(arrived, 2, 'both jobs held a batch at the same time')
    const sent = [...left.handedOverTo(), ...right.handedOverTo()]
    assert.ok(unique(sent), 'no address was handed over twice')
    assert.deepEqual(sent.sort(), emails)
    assert.deepEqual([left.handedOver.length, right.handedOver.length].sort((a, b) => a - b),
      [10, NEWSLETTER_BATCH_SIZE])
    const campaign = await campaignOf(fixture, id)
    assert.equal(campaign.sentCount, emails.length)
  })
})

runDatabaseTest('a claim skips rows another transaction holds instead of waiting for them', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(8)
    const id = await fixture.campaign(emails)
    let claimed: Awaited<ReturnType<typeof claimRecipients>> = []
    await fixture.prisma.$transaction(async (tx) => {
      const held = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM newsletter_recipients
        WHERE campaign_id = ${id}::uuid ORDER BY id LIMIT 3 FOR UPDATE
      `)
      // Another connection claims while these three are locked.
      claimed = await claimRecipients(fixture.prisma, id, NEWSLETTER_BATCH_SIZE)
      assert.equal(claimed.length, 5)
      assert.ok(claimed.every((row) => !held.some((other) => other.id === row.id)))
    })
    assert.equal(new Set(claimed.map((row) => row.claimedAt)).size, 1, 'one batch is one claim')
    assert.equal((await claimRecipients(fixture.prisma, id, NEWSLETTER_BATCH_SIZE)).length, 3, 'the rest, once free')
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

runDatabaseTest('three refusals in a row stop the batch even when each settles its row', async () => {
  await withNewsletter(async (fixture) => {
    // A server answering everyone with the same "no such mailbox" is answering about the sender.
    const emails = people(5)
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox(() => refused('rcpt', '550 5.1.1 Recipient address rejected'))

    await fixture.send(id, mailbox)

    assert.equal(mailbox.asked.length, 3, 'the batch stopped at the third')
    assert.deepEqual(Object.values(await states(fixture, id)), ['bounced', 'bounced', 'bounced', 'pending', 'pending'])
    assert.equal((await campaignOf(fixture, id)).pauseReason, 'providerLimit')
  })
})

runDatabaseTest("a refusal of the sender's own address at RCPT pauses the campaign and settles nobody", async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    let dnsBroken = true
    // Postfix checks the sender at RCPT and says so with a status about the sender: 4.1.8.
    const mailbox = fakeMailbox(() => dnsBroken
      ? refused('rcpt', '450 4.1.8 <news@acme.test>: Sender address rejected: Domain not found') : ACCEPTED)

    await fixture.send(id, mailbox)
    assert.equal(mailbox.asked.length, 1)
    assert.ok(Object.values(await states(fixture, id)).every((state) => state === 'pending'))
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.pauseReason, campaign.failedCount, campaign.bouncedCount], ['providerLimit', 0, 0])

    dnsBroken = false
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 3, 0])
  })
})

runDatabaseTest('a refusal that does not name the address neither bounces nor skips it: one more turn, last in line', async () => {
  await withNewsletter(async (fixture) => {
    const emails = ['ada@example.com', 'odd@example.com', 'zed@example.com']
    const id = await fixture.campaign(emails)
    // No status: a server that says only "550" may mean the address or the sender.
    const mailbox = fakeMailbox((email) => email.startsWith('odd') ? refused('rcpt', '550 Rejected') : ACCEPTED)

    await fixture.send(id, mailbox)
    assert.deepEqual(await states(fixture, id),
      { 'ada@example.com': 'sent', 'odd@example.com': 'pending', 'zed@example.com': 'sent' })
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.pausedUntil, campaign.failedCount], ['sending', null, 0],
      'one such answer among accepted ones is not the provider refusing the sender')

    await fixture.send(id, mailbox)
    const odd = (await fixture.recipients(id)).get('odd@example.com')
    assert.deepEqual([odd?.state, odd?.failure, odd?.bounce], ['failed', '550 Rejected', null])
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount, campaign.bouncedCount],
      ['sent', 2, 1, 0])
    assert.equal(await fixture.prisma.newsletterSuppression.count({ where: { teamId: fixture.teamId } }), 0)
    assert.deepEqual(mailbox.handedOverTo().sort(), ['ada@example.com', 'zed@example.com'])
  })
})

runDatabaseTest('addresses a server keeps refusing are settled on their second turn, and cannot keep a campaign open', async () => {
  await withNewsletter(async (fixture) => {
    const refusedTwice = ['odd1@example.com', 'odd2@example.com', 'odd3@example.com', 'odd4@example.com']
    const emails = [refusedTwice[0], 'ada@example.com', refusedTwice[1], 'bob@example.com', refusedTwice[2],
      'cyd@example.com', refusedTwice[3], 'zed@example.com'].map((email) => email ?? '')
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox((email) => email.startsWith('odd') ? refused('rcpt', '550 Rejected') : ACCEPTED)

    // Among accepted mail, each refusal is one address's: nothing pauses, and the four go to the back.
    await fixture.send(id, mailbox)
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.sentCount, campaign.failedCount, campaign.pausedUntil], [4, 0, null])

    // Their second turn. Three refusals in a row still stop the batch, so the fourth waits out a pause.
    await fixture.send(id, mailbox)
    assert.deepEqual(Object.values(await states(fixture, id)).filter((state) => state !== 'sent'),
      ['failed', 'failed', 'failed', 'pending'])
    assert.equal((await campaignOf(fixture, id)).pauseReason, 'providerLimit')

    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual(
      [campaign.status, campaign.sentCount, campaign.failedCount, campaign.bouncedCount, campaign.pausedUntil],
      ['sent', 4, 4, 0, null],
    )
    assert.equal(await fixture.prisma.newsletterSuppression.count({ where: { teamId: fixture.teamId } }), 0)
    for (const email of refusedTwice) {
      assert.equal(mailbox.asked.filter((address) => address === email).length, 2, 'asked about twice, and no more')
    }

    // A pause holds back the people still waiting. With nobody left, the campaign simply ends.
    const lastThree = await fixture.campaign([refusedTwice[0], 'ada@example.com', refusedTwice[1], 'bob@example.com',
      refusedTwice[2]].map((email) => email ?? ''))
    await fixture.send(lastThree, mailbox)
    await fixture.send(lastThree, mailbox)
    campaign = await campaignOf(fixture, lastThree)
    assert.deepEqual([campaign.status, campaign.failedCount, campaign.pausedUntil, campaign.pauseReason],
      ['sent', 3, null, null])
  })
})

runDatabaseTest('a server refusing everyone is refusing the sender: the campaign pauses and nobody is written off', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(6)
    const id = await fixture.campaign(emails)
    let limited = true
    const mailbox = fakeMailbox(() => limited ? refused('rcpt', '550 Sender rate exceeded') : ACCEPTED)

    await fixture.send(id, mailbox)
    assert.equal(mailbox.asked.length, 3, 'three in a row is enough to stop asking')
    assert.ok(Object.values(await states(fixture, id)).every((state) => state === 'pending'))
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.pauseReason, campaign.failedCount, campaign.bouncedCount, campaign.sentCount],
      ['providerLimit', 0, 0, 0])
    assert.equal(await fixture.prisma.newsletterSuppression.count({ where: { teamId: fixture.teamId } }), 0)

    // The limit lifts. The people not yet asked about go first, then the three who were.
    limited = false
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount, campaign.pausedUntil, campaign.pauseReason],
      ['sent', 6, 0, null, null])
    assert.deepEqual(mailbox.asked.slice(3), [...emails.slice(3), ...emails.slice(0, 3)])
    assert.deepEqual(mailbox.handedOverTo(), mailbox.asked.slice(3), 'each of them once')
  })
})

runDatabaseTest('"not now" pauses the campaign, returns the unsent rows, and it resumes by itself', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(5)
    const id = await fixture.campaign(emails)
    let limited = true
    const mailbox = fakeMailbox((email) => limited && email === emails[2]
      ? refused('rcpt', '421 4.7.0 Try again later, closing connection', false) : ACCEPTED)

    await fixture.send(id, mailbox)
    assert.deepEqual(mailbox.handedOverTo(), emails.slice(0, 2))
    assert.deepEqual(Object.values(await states(fixture, id)), ['sent', 'sent', 'pending', 'pending', 'pending'])
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.pauseReason, campaign.sentCount, campaign.failedCount],
      ['sending', 'providerLimit', 2, 0])
    const pause = await pausedForMs(fixture, id)
    assert.ok(pause > NEWSLETTER_MIN_PAUSE_MS - 30_000 && pause <= NEWSLETTER_MIN_PAUSE_MS, `five minutes (${pause} ms)`)
    const queued = await fixture.queued(id)
    assert.equal(queued.length, 1, 'the one job queued is the one that ends the pause')
    assert.ok((queued[0]?.dueInMs ?? 0) > NEWSLETTER_MIN_PAUSE_MS - 30_000, 'and it is due when the pause ends')

    // A job that arrives while it is paused does not sign in, let alone send: it
    // goes back in the queue until just after the pause.
    await assert.rejects(fixture.send(id, mailbox), (error: unknown) => error instanceof QueueRetryAfterError
      && error.delayMs > pause - 30_000 && error.delayMs <= NEWSLETTER_MIN_PAUSE_MS + 1_000)
    assert.equal(mailbox.state.sessions, 1)

    limited = false
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.pausedUntil, campaign.pauseReason],
      ['sent', 5, null, null])
    assert.deepEqual(mailbox.handedOverTo().sort(), emails)
    assert.ok(unique(mailbox.handedOverTo()))
  })
})

runDatabaseTest('a quota answered after the body is an answer: that copy was not taken, and goes again after the pause', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    let limited = true
    // The day's allowance runs out after the first message.
    const mailbox = fakeMailbox((email) => limited && email !== emails[0]
      ? refused('body', '554 5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException') : ACCEPTED)

    await fixture.send(id, mailbox)
    assert.deepEqual(Object.values(await states(fixture, id)), ['sent', 'pending', 'pending'])
    assert.equal((await campaignOf(fixture, id)).pauseReason, 'providerLimit')
    assert.deepEqual(mailbox.asked, emails.slice(0, 2), 'nobody after the refusal was offered')

    // Each wait is twice the time since a message was last accepted: half an hour of refusals waits an hour.
    await fixture.prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_recipients SET sent_at = now() - interval '30 minutes'
      WHERE campaign_id = ${id}::uuid AND state = 'sent'
    `)
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    const second = await pausedForMs(fixture, id)
    assert.ok(Math.abs(second - 60 * 60_000) < 60_000, `an hour (${second} ms)`)
    assert.deepEqual(mailbox.asked, emails, 'the person not yet tried was asked about before the one already refused')
    const campaignNow = await campaignOf(fixture, id)
    assert.deepEqual([campaignNow.failedCount, campaignNow.sentCount], [0, 1], 'and nobody is failed for the provider\'s limit')

    limited = false
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 3, 0])
    assert.ok(unique(mailbox.handedOverTo()))
  })
})

runDatabaseTest('an email handed over and never answered is failed, and never sent again', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox((email, turn) => email === emails[0] && turn === 1
      ? { error: new Error('The mail server did not respond in time.'), outcome: 'unknown' } : ACCEPTED)

    await fixture.send(id, mailbox)
    const lost = (await fixture.recipients(id)).get(emails[0] ?? '')
    assert.deepEqual([lost?.state, lost?.failure], ['failed', NEWSLETTER_SEND_FAILURES.outcomeUnknown])
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.failedCount, campaign.sentCount, campaign.pauseReason], [1, 0, 'senderUnavailable'])

    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 2, 1])
    assert.equal(mailbox.asked.filter((email) => email === emails[0]).length, 1, 'it was offered to a server once')
  })
})

runDatabaseTest('a mailbox that will not sign in pauses the campaign and fails nobody', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    const locked = fakeMailbox(undefined, async () => {
      throw new SmtpError('The mail server rejected the username or password (535).', 535, 'auth')
    })

    await fixture.send(id, locked)
    assert.ok(Object.values(await states(fixture, id)).every((state) => state === 'pending'))
    const rows = await fixture.recipients(id)
    assert.ok([...rows.values()].every((row) => row.claimedAt === null && row.messageId === null))
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.pauseReason, campaign.failedCount], ['sending', 'senderUnavailable', 0])
    const mailbox = await fixture.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: fixture.mailboxId } })
    assert.equal(mailbox.status, 'needs_reauthorization', 'marked as every other mailbox path marks it')

    // Until somebody reconnects it, the campaign looks at the row and never dials.
    await fixture.endPause(id)
    await fixture.send(id, locked)
    assert.equal(locked.state.sessions, 1)
    campaign = await campaignOf(fixture, id)
    assert.equal(campaign.pauseReason, 'senderUnavailable')
    assert.ok(await pausedForMs(fixture, id) > 0)

    // Reconnected: it carries on where it stopped.
    await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId }, data: { status: 'active' } })
    await fixture.endPause(id)
    const working = fakeMailbox()
    await fixture.send(id, working)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.pauseReason], ['sent', 3, null])
  })
})

runDatabaseTest('a campaign with no mailbox it may use waits for one', async () => {
  await withNewsletter(async (fixture) => {
    const mailbox = fakeMailbox()
    const project = await fixture.prisma.project.create({
      data: { name: 'Elsewhere', organizationId: fixture.organizationId },
    })
    const otherTeam = await fixture.prisma.team.create({ data: { name: 'Elsewhere', projectId: project.id } })
    const foreign = await fixture.prisma.mailboxConnection.create({ data: {
      address: `other-${fixture.mailboxId}@acme.test`, imapHost: 'mail.acme.test', imapPort: 993, label: 'Other',
      organizationId: fixture.organizationId, smtpHost: 'mail.acme.test', smtpPort: 465, status: 'active',
      teamId: otherTeam.id, username: 'other@acme.test',
    } })

    const removed = await fixture.campaign(people(2), { senderConnectionId: null })
    const anotherTeams = await fixture.campaign(people(2), { senderConnectionId: foreign.id })
    for (const id of [removed, anotherTeams]) {
      await fixture.send(id, mailbox)
      const campaign = await campaignOf(fixture, id)
      assert.deepEqual([campaign.status, campaign.pauseReason, campaign.failedCount], ['sending', 'senderUnavailable', 0])
      assert.ok(Object.values(await states(fixture, id)).every((state) => state === 'pending'))
      assert.ok((await fixture.queued(id)).length > 0, 'and looks again later')
    }
    assert.equal(mailbox.state.sessions, 0)

    // A mailbox with no stored password is one to reconnect, not one to dial.
    const noPassword = await fixture.campaign(people(2))
    await fixture.prisma.mailboxConnectionCredential.delete({ where: { connectionId: fixture.mailboxId } })
    await fixture.send(noPassword, mailbox)
    assert.equal((await campaignOf(fixture, noPassword)).pauseReason, 'senderUnavailable')
    assert.equal(mailbox.state.sessions, 0)
    assert.equal((await fixture.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: fixture.mailboxId } })).status,
      'needs_reauthorization')
  })
})

runDatabaseTest('a mailbox out of reach pauses the campaign, and a connection lost mid-batch delivered nothing', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(4)
    const id = await fixture.campaign(emails)
    const unreachable = fakeMailbox(undefined, async () => { throw new MailDialError('No route to the mail server.') })
    await fixture.send(id, unreachable)
    let campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.pauseReason, campaign.failedCount], ['senderUnavailable', 0])
    assert.equal((await fixture.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: fixture.mailboxId } })).status,
      'active', 'a server that cannot be reached is not a rejected password')

    await fixture.endPause(id)
    let dropped = false
    const flaky = fakeMailbox((email) => {
      if (email !== emails[1] || dropped) return ACCEPTED
      dropped = true
      return { outcome: 'dropped' }
    })
    await fixture.send(id, flaky)
    assert.deepEqual(Object.values(await states(fixture, id)), ['sent', 'pending', 'pending', 'pending'])
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.pauseReason, campaign.failedCount, campaign.sentCount], ['senderUnavailable', 0, 1])

    await fixture.endPause(id)
    await fixture.send(id, flaky)
    campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 4, 0])
    assert.ok(unique(flaky.handedOverTo()))
    // The address the connection broke on went behind the two not yet tried.
    assert.deepEqual(flaky.asked, [emails[0], emails[1], emails[2], emails[3], emails[1]])
  })
})

runDatabaseTest('an address the connection breaks on every time cannot hold the list up', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    const mailbox = fakeMailbox((email) => email === emails[0] ? { outcome: 'dropped' } : ACCEPTED)

    await fixture.send(id, mailbox)
    await fixture.endPause(id)
    await fixture.send(id, mailbox)
    assert.equal((await campaignOf(fixture, id)).sentCount, 2, 'the others went first')
    await fixture.endPause(id)
    await fixture.send(id, mailbox)

    const first = (await fixture.recipients(id)).get(emails[0] ?? '')
    assert.deepEqual([first?.state, first?.failure], ['failed', NEWSLETTER_SEND_FAILURES.connectionLost])
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 2, 1])
    assert.equal(mailbox.handedOver.length, 2, 'nothing was ever handed over for it')
  })
})

runDatabaseTest('a job that meets a pause set by another, later in the same minute, waits for that one', async () => {
  await withNewsletter(async (fixture) => {
    const id = await fixture.campaign(people(2))
    // Another worker's pause, ending half a minute from now, whose own job a minute's key swallowed.
    await fixture.prisma.$executeRaw(Prisma.sql`
      UPDATE newsletter_campaigns
      SET paused_until = now() + interval '30 seconds', pause_reason = 'providerLimit'
      WHERE id = ${id}::uuid
    `)
    await assert.rejects(fixture.send(id, fakeMailbox()), (error: unknown) => error instanceof QueueRetryAfterError
      && error.delayMs > 29_000 && error.delayMs <= 31_000)
  })
})

runDatabaseTest('a claim left by a worker that died is failed if its email may have left, and never resent', async () => {
  await withNewsletter(async (fixture) => {
    const emails = ['inflight@example.com', 'claimed-only@example.com', 'waiting@example.com']
    const id = await fixture.campaign(emails)
    const claimed = await claimRecipients(fixture.prisma, id, 2)
    const inflight = claimed.find((row) => row.email === 'inflight@example.com')
    assert.ok(inflight)
    // The dead worker had stamped one row — its message was on its way, or about to be — and only held the other.
    await fixture.prisma.newsletterRecipient.update({
      where: { id: inflight.id }, data: { messageId: newsletterMessageId(inflight.id, fixture.address) },
    })
    const mailbox = fakeMailbox()

    // Inside the horizon the claims are somebody's: the job leaves them, and the campaign stays open.
    await fixture.send(id, mailbox)
    assert.deepEqual(await states(fixture, id), {
      'claimed-only@example.com': 'sending', 'inflight@example.com': 'sending', 'waiting@example.com': 'sent',
    })
    assert.equal((await campaignOf(fixture, id)).status, 'sending')
    assert.ok((await fixture.queued(id)).length > 0, 'it looks again')

    await ageClaims(fixture, id)
    await fixture.send(id, mailbox)
    const rows = await fixture.recipients(id)
    assert.deepEqual(
      [rows.get('inflight@example.com')?.state, rows.get('inflight@example.com')?.failure],
      ['failed', NEWSLETTER_SEND_FAILURES.outcomeUnknown],
    )
    assert.equal(rows.get('claimed-only@example.com')?.state, 'sent', 'a row no server was offered is simply sent')
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.sentCount, campaign.failedCount], ['sent', 2, 1])
    assert.ok(!mailbox.asked.includes('inflight@example.com'), 'the email whose outcome is unknown was never sent again')
  })
})

runDatabaseTest('a worker whose claim was taken away sends nothing more, and a late answer corrects the record', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(3)
    const id = await fixture.campaign(emails)
    // While the first message is with the server, this worker's claims run
    // past the horizon and another job settles them.
    const mailbox = fakeMailbox(async (email) => {
      if (email === emails[0]) {
        await ageClaims(fixture, id)
        assert.deepEqual(
          await settleStaleClaims(fixture.prisma, id, NEWSLETTER_SEND_FAILURES.outcomeUnknown),
          { failed: 1, released: 2 },
        )
      }
      return ACCEPTED
    })

    await fixture.send(id, mailbox)

    assert.deepEqual(mailbox.asked, [emails[0]], 'the rows it no longer held were not sent by it')
    const rows = await fixture.recipients(id)
    assert.equal(rows.get(emails[0] ?? '')?.state, 'sent', 'the server took it: that is what the row says')
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.sentCount, campaign.failedCount], [1, 0], 'and the counts moved with it')
    assert.deepEqual([rows.get(emails[1] ?? '')?.state, rows.get(emails[2] ?? '')?.state], ['pending', 'pending'])
  })
})

runDatabaseTest('a drain stops the batch between two messages and hands the rest back', async () => {
  await withNewsletter(async (fixture) => {
    const emails = people(4)
    const id = await fixture.campaign(emails)
    const drain = new AbortController()
    const mailbox = fakeMailbox((email) => {
      if (email === emails[1]) drain.abort(new Error('worker_drain_started'))
      return ACCEPTED
    })

    await fixture.send(id, mailbox, drain.signal)

    assert.deepEqual(Object.values(await states(fixture, id)), ['sent', 'sent', 'pending', 'pending'],
      'the message in flight was settled, the rest were not begun')
    const campaign = await campaignOf(fixture, id)
    assert.deepEqual([campaign.status, campaign.pausedUntil, campaign.sentCount], ['sending', null, 2])
    assert.ok((await fixture.queued(id)).length > 0, 'another worker picks it up')

    await fixture.send(id, mailbox)
    assert.equal((await campaignOf(fixture, id)).status, 'sent')
    assert.ok(unique(mailbox.handedOverTo()))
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
