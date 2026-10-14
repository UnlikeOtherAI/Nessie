import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { NEWSLETTER_SEND_FAILURES, type ConnectedMailMessage } from '@nessie/schemas'
import {
  newsletterMessageId,
  newsletterSkippedEmails,
  recordNewsletterDeliveryReport,
  syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import { NEWSLETTER_ENCRYPTION, fakeMailbox, withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A newsletter that came back: the delivery-status notification is seen where
 * Clients reads the team's mailbox, and settles the recipient it names. The
 * mailbox is a fake at the provider boundary; the sync and its transaction
 * are the real ones.
 */

type Report = NonNullable<ConnectedMailMessage['deliveryReport']>

/** The team reads the campaign's own mailbox in Clients. */
const enroll = async (fixture: NewsletterFixture): Promise<string> => {
  const endpoint = await fixture.prisma.commsEndpoint.create({ data: {
    address: fixture.address, createdAt: new Date(Date.now() - 86_400_000), externalAccountId: fixture.mailboxId,
    label: 'News', mailboxConnectionId: fixture.mailboxId, monitorUserId: fixture.memberId,
    organizationId: fixture.organizationId, provider: 'email', status: 'active', teamId: fixture.teamId,
    grants: { create: { grantedByUserId: fixture.memberId, role: 'manager', userId: fixture.memberId } },
  } })
  return endpoint.id
}

/** A notification as the mail reader hands it over: its paragraph for a person, and its own fields. */
const notification = (report: Report | null, id = randomUUID()): ConnectedMailMessage => ({
  arrivedAt: new Date().toISOString(),
  attachments: [],
  automated: true,
  blockedRemoteContent: false,
  // Any language, any wording: nothing reads it.
  body: 'Vaši zprávu se nepodařilo doručit. / Ur msg cudnt b deliverd, sry!! Message-ID: <nl-not-this@acme.test>',
  bodyFormat: 'text',
  cc: [],
  ...(report ? { deliveryReport: report } : {}),
  from: 'mailer-daemon@mx.example.com',
  id,
  inReplyTo: null,
  messageId: `${id}@mx.example.com`,
  receivedAt: new Date().toISOString(),
  subject: 'Undelivered Mail Returned to Sender',
  threadId: `thread-${id}`,
  to: ['news@acme.test'],
})

/** One pass of the mailbox sync over the given notifications, each its own thread. */
const arrive = async (fixture: NewsletterFixture, endpointId: string, messages: ConnectedMailMessage[]) =>
  syncCommsMailboxEndpoint(fixture.prisma, {
    actorUserId: fixture.memberId, endpointId, history: false, monitorOnly: true,
    organizationId: fixture.organizationId,
  }, {
    authorizeRead: async () => 'allowed',
    encryptionSecret: NEWSLETTER_ENCRYPTION,
    listThreads: async () => ({ items: messages.map((message) => ({
      from: message.from, hasAttachments: false, id: message.threadId, messageCount: 1,
      receivedAt: message.receivedAt, snippet: 'Undelivered', subject: message.subject, unread: true,
    })) }),
    readThread: async (_prisma, _actor, input) => ({
      earlierMessagesMayExist: false,
      id: input.threadId,
      messages: messages.filter((message) => message.threadId === input.threadId),
    }),
  })

const sentCampaign = async (fixture: NewsletterFixture, emails: string[]) => {
  const id = await fixture.campaign(emails)
  await fixture.send(id, fakeMailbox())
  const rows = await fixture.recipients(id)
  return { id, messageIdOf: (email: string) => rows.get(email)?.messageId ?? '' }
}

const countsOf = async (fixture: NewsletterFixture, id: string) => {
  const campaign = await fixture.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })
  return { bounced: campaign.bouncedCount, failed: campaign.failedCount, sent: campaign.sentCount }
}

runDatabaseTest('a notification that a message was not delivered bounces its recipient, once', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const emails = ['ada@example.com', 'petra@example.com', 'zed@example.com']
    const campaign = await sentCampaign(fixture, emails)
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 0, failed: 0, sent: 3 })

    const bounce = notification({
      action: 'failed',
      diagnostic: 'smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected: User unknown',
      originalMessageId: campaign.messageIdOf('petra@example.com'),
      status: '5.1.1',
    })
    await arrive(fixture, endpointId, [bounce])

    const petra = (await fixture.recipients(campaign.id)).get('petra@example.com')
    assert.deepEqual([petra?.state, petra?.bounce, petra?.failure],
      ['bounced', 'hard', 'smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected: User unknown'])
    assert.ok(petra?.sentAt, 'it was sent, and came back')
    // It had been handed over, so it stays counted as sent: delivered is sent less bounced.
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 1, failed: 0, sent: 3 })
    const skipped = await newsletterSkippedEmails(fixture.prisma, {
      emails, listId: fixture.listId, teamId: fixture.teamId,
    })
    assert.deepEqual([...skipped], [['petra@example.com', 'bounced']])

    // The mailbox is read again and again; a notification already stored is not counted again.
    await arrive(fixture, endpointId, [bounce])
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 1, failed: 0, sent: 3 })
    const others = await fixture.recipients(campaign.id)
    assert.deepEqual([others.get('ada@example.com')?.state, others.get('zed@example.com')?.state], ['sent', 'sent'])
  })
})

runDatabaseTest('only a status that names the address skips it; one still trying is not a bounce at all', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const emails = ['slow@example.com', 'full@example.com', 'gmail-user@example.com']
    const campaign = await sentCampaign(fixture, emails)

    await arrive(fixture, endpointId, [
      // Still trying: the message may yet arrive, and a later notification says if it did not.
      notification({
        action: 'delayed', diagnostic: null, originalMessageId: campaign.messageIdOf('slow@example.com'),
        status: '4.4.1',
      }),
      notification({
        action: 'failed', diagnostic: 'smtp; 452 4.2.2 Mailbox full',
        originalMessageId: campaign.messageIdOf('full@example.com'), status: '4.2.2',
      }),
      // Refused for good — because of the sender's domain, which is true of every recipient there.
      notification({
        action: 'failed', diagnostic: 'smtp; 550 5.7.26 This mail is unauthenticated',
        originalMessageId: campaign.messageIdOf('gmail-user@example.com'), status: '5.7.26',
      }),
    ])
    let rows = await fixture.recipients(campaign.id)
    assert.equal(rows.get('slow@example.com')?.state, 'sent')
    assert.deepEqual([rows.get('full@example.com')?.state, rows.get('full@example.com')?.bounce], ['bounced', 'soft'])
    assert.deepEqual(
      [rows.get('gmail-user@example.com')?.state, rows.get('gmail-user@example.com')?.bounce], ['bounced', 'soft'],
      'it did not arrive, and the address is not written off for the sender\'s fault',
    )
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 2, failed: 0, sent: 3 })
    assert.equal(await fixture.prisma.newsletterSuppression.count({ where: { teamId: fixture.teamId } }), 0)

    // The mailbox is later switched off: the soft bounce turns hard, is counted once, and only then is it skipped.
    await arrive(fixture, endpointId, [notification({
      action: 'failed', diagnostic: null, originalMessageId: campaign.messageIdOf('full@example.com'), status: '5.2.1',
    })])
    rows = await fixture.recipients(campaign.id)
    assert.deepEqual(
      [rows.get('full@example.com')?.bounce, rows.get('full@example.com')?.failure], ['hard', '5.2.1'],
      'with no words from the server, the status is what is known',
    )
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 2, failed: 0, sent: 3 })
    assert.equal(await fixture.prisma.newsletterSuppression.count({
      where: { email: 'full@example.com', kind: 'bounced', teamId: fixture.teamId },
    }), 1)
  })
})

runDatabaseTest('a bounce for an email whose outcome was not known settles what happened to it', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const id = await fixture.campaign(['lost@example.com', 'ada@example.com'])
    await fixture.send(id, fakeMailbox((email) => email.startsWith('lost')
      ? { error: new Error('The mail server did not respond in time.'), outcome: 'unknown' } : { outcome: 'accepted' }))
    await fixture.endPause(id)
    await fixture.send(id, fakeMailbox())
    const lost = (await fixture.recipients(id)).get('lost@example.com')
    assert.equal(lost?.failure, NEWSLETTER_SEND_FAILURES.outcomeUnknown)
    assert.deepEqual(await countsOf(fixture, id), { bounced: 0, failed: 1, sent: 1 })

    await arrive(fixture, endpointId, [notification({
      action: 'failed', diagnostic: 'smtp; 550 5.1.1 No such user', originalMessageId: lost?.messageId ?? '',
      status: '5.1.1',
    })])

    // It had left after all, and came back.
    assert.equal((await fixture.recipients(id)).get('lost@example.com')?.state, 'bounced')
    assert.deepEqual(await countsOf(fixture, id), { bounced: 1, failed: 0, sent: 2 })
  })
})

runDatabaseTest('only a report about one of this team\'s own messages settles anything', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const campaign = await sentCampaign(fixture, ['ada@example.com'])
    const ada = (await fixture.recipients(campaign.id)).get('ada@example.com')
    assert.ok(ada?.messageId)

    await arrive(fixture, endpointId, [
      // An automatic message that is not a delivery report, whatever its words quote.
      notification(null),
      // A report about somebody's ordinary email.
      notification({ action: 'failed', diagnostic: null, originalMessageId: 'nessie-1234@acme.test', status: '5.1.1' }),
      // A report naming a recipient that does not exist, and one naming this row under another sender's domain.
      notification({
        action: 'failed', diagnostic: null, originalMessageId: newsletterMessageId(randomUUID(), fixture.address),
        status: '5.1.1',
      }),
      notification({
        action: 'failed', diagnostic: null, originalMessageId: newsletterMessageId(ada.id, 'news@elsewhere.test'),
        status: '5.1.1',
      }),
      // A report with no status to read.
      notification({ action: 'failed', diagnostic: 'no such user', originalMessageId: ada.messageId, status: null }),
    ])
    assert.equal((await fixture.recipients(campaign.id)).get('ada@example.com')?.state, 'sent')
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 0, failed: 0, sent: 1 })

    // The same report read in another team's mailbox names nothing there: the team is the boundary.
    const project = await fixture.prisma.project.create({
      data: { name: 'Elsewhere', organizationId: fixture.organizationId },
    })
    const otherTeam = await fixture.prisma.team.create({ data: { name: 'Elsewhere', projectId: project.id } })
    const report = { action: 'failed', diagnostic: null, originalMessageId: ada.messageId, status: '5.1.1' }
    assert.equal(await fixture.prisma.$transaction((tx) => recordNewsletterDeliveryReport(tx, {
      organizationId: fixture.organizationId, report, teamId: otherTeam.id,
    })), 'ignored')
    assert.equal(await fixture.prisma.$transaction((tx) => recordNewsletterDeliveryReport(tx, {
      organizationId: fixture.organizationId, report, teamId: fixture.teamId,
    })), 'recorded')
  })
})
