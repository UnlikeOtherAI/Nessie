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

/** A report that gave up on `to`, as the notification's own fields state it. */
const failedFor = (to: string, messageId: string, status: string, diagnostic: string | null = null): Report =>
  ({ action: 'failed', diagnostic, finalRecipient: to, originalMessageId: messageId, status })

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

const skippedOf = async (fixture: NewsletterFixture, emails: string[]) => [...await newsletterSkippedEmails(
  fixture.prisma, { emails, listId: fixture.listId, teamId: fixture.teamId },
)]

runDatabaseTest('a notification that a message was not delivered bounces its recipient, once', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const emails = ['ada@example.com', 'petra@example.com', 'zed@example.com']
    const campaign = await sentCampaign(fixture, emails)
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 0, failed: 0, sent: 3 })

    const bounce = notification(failedFor('petra@example.com', campaign.messageIdOf('petra@example.com'), '5.1.1',
      'smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected: User unknown'))
    await arrive(fixture, endpointId, [bounce])

    const petra = (await fixture.recipients(campaign.id)).get('petra@example.com')
    assert.deepEqual([petra?.state, petra?.bounce, petra?.failure],
      ['bounced', 'hard', 'smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected: User unknown'])
    assert.ok(petra?.sentAt, 'it was sent, and came back')
    // It had been handed over, so it stays counted as sent: delivered is sent less bounced.
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 1, failed: 0, sent: 3 })
    assert.deepEqual(await skippedOf(fixture, emails), [['petra@example.com', 'bounced']])
    const suppression = await fixture.prisma.newsletterSuppression.findFirstOrThrow({
      where: { email: 'petra@example.com', teamId: fixture.teamId },
    })
    assert.deepEqual([suppression.campaignId, suppression.authorityId, suppression.providerRecordId],
      [campaign.id, fixture.organizationId, 'record-petra@example.com'], 'the record page finds why by them')

    // The mailbox is read again and again; a notification already stored is not counted again.
    await arrive(fixture, endpointId, [bounce])
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 1, failed: 0, sent: 3 })
    const others = await fixture.recipients(campaign.id)
    assert.deepEqual([others.get('ada@example.com')?.state, others.get('zed@example.com')?.state], ['sent', 'sent'])
  })
})

runDatabaseTest('only a status that names the address, about the address itself, skips it', async () => {
  await withNewsletter(async (fixture) => {
    const endpointId = await enroll(fixture)
    const emails = ['slow@example.com', 'full@example.com', 'gmail-user@example.com', 'forwards@example.com']
    const campaign = await sentCampaign(fixture, emails)
    const id = (email: string) => campaign.messageIdOf(email)

    await arrive(fixture, endpointId, [
      // Still trying: the message may yet arrive, and a later notification says if it did not.
      notification({ ...failedFor('slow@example.com', id('slow@example.com'), '4.4.1'), action: 'delayed' }),
      notification(failedFor('full@example.com', id('full@example.com'), '4.2.2', 'smtp; 452 4.2.2 Mailbox full')),
      // Refused for good — because of the sender's domain, which is true of every recipient there.
      notification(failedFor('gmail-user@example.com', id('gmail-user@example.com'), '5.7.26',
        'smtp; 550 5.7.26 This mail is unauthenticated')),
      // The address forwards its mail, and the address it forwards to is the one that is gone.
      notification(failedFor('old-box@elsewhere.test', id('forwards@example.com'), '5.1.1')),
    ])

    // A soft bounce is a mark on a row that stays sent: it arrived nowhere, and the address is not written off.
    const rows = await fixture.recipients(campaign.id)
    const stateOf = (email: string) => [rows.get(email)?.state, rows.get(email)?.bounce]
    assert.deepEqual(stateOf('slow@example.com'), ['sent', null])
    assert.deepEqual(stateOf('full@example.com'), ['sent', 'soft'])
    assert.deepEqual(stateOf('gmail-user@example.com'), ['sent', 'soft'])
    assert.deepEqual(stateOf('forwards@example.com'), ['sent', 'soft'])
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 0, failed: 0, sent: 4 })
    assert.deepEqual(await skippedOf(fixture, emails), [])

    // The mailbox is later switched off: the soft bounce turns hard, is counted once, and only then is it skipped.
    await arrive(fixture, endpointId, [notification(failedFor('full@example.com', id('full@example.com'), '5.2.1'))])
    const full = (await fixture.recipients(campaign.id)).get('full@example.com')
    assert.deepEqual([full?.state, full?.bounce, full?.failure], ['bounced', 'hard', '5.2.1'],
      'with no words from the server, the status is what is known')
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 1, failed: 0, sent: 4 })
    assert.deepEqual(await skippedOf(fixture, emails), [['full@example.com', 'bounced']])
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

    await arrive(fixture, endpointId, [notification(failedFor('lost@example.com', lost?.messageId ?? '', '5.1.1',
      'smtp; 550 5.1.1 No such user'))])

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
      notification(failedFor('ada@example.com', 'nessie-1234@acme.test', '5.1.1')),
      // A report naming a recipient that does not exist, and one naming this row under another sender's domain.
      notification(failedFor('ada@example.com', newsletterMessageId(randomUUID(), fixture.address), '5.1.1')),
      notification(failedFor('ada@example.com', newsletterMessageId(ada.id, 'news@elsewhere.test'), '5.1.1')),
      // A report with no status to read.
      notification({ ...failedFor('ada@example.com', ada.messageId, '5.1.1', 'no such user'), status: null }),
    ])
    assert.equal((await fixture.recipients(campaign.id)).get('ada@example.com')?.state, 'sent')
    assert.deepEqual(await countsOf(fixture, campaign.id), { bounced: 0, failed: 0, sent: 1 })

    // The same report read in another team's mailbox names nothing there: the team is the boundary.
    const project = await fixture.prisma.project.create({
      data: { name: 'Elsewhere', organizationId: fixture.organizationId },
    })
    const otherTeam = await fixture.prisma.team.create({ data: { name: 'Elsewhere', projectId: project.id } })
    const report = failedFor('ada@example.com', ada.messageId, '5.1.1')
    assert.equal(await fixture.prisma.$transaction((tx) => recordNewsletterDeliveryReport(tx, {
      organizationId: fixture.organizationId, report, teamId: otherTeam.id,
    })), 'ignored')
    assert.equal(await fixture.prisma.$transaction((tx) => recordNewsletterDeliveryReport(tx, {
      organizationId: fixture.organizationId, report, teamId: fixture.teamId,
    })), 'recorded')
  })
})
