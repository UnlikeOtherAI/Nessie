import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'

import type { ConnectedMailDeps } from '../src/connected-mail.js'
import {
  restoreOutboxItem,
  sendBackOutboxItems,
  skipOutboxItem,
  unscheduleOutboxItem,
  updateOutboxItemMessage,
} from '../src/outbox/answers.js'
import {
  claimOutboxItemForSend,
  claimScheduledOutboxSend,
  outboxFailureFor,
  sendOutboxClaim,
  settleOutboxSend,
  settleStaleOutboxClaims,
} from '../src/outbox/deliver.js'
import { recordOutboxDeliveryReport } from '../src/outbox/delivery-report.js'
import { addNewsletterSuppression } from '../src/newsletter-suppression.js'
import { OutboxError } from '../src/outbox/errors.js'
import { reviseOutboxItems } from '../src/outbox/prepare.js'
import { listOutboxItems, outboxRequestView, outboxSummary } from '../src/outbox/reads.js'
import { loadOutboxItem, outboxAgentReadableWhere } from '../src/outbox/rows.js'
import { scheduleOutboxItem } from '../src/outbox/schedule.js'
import { outboxFixture } from './outbox-fixture.js'

type Fixture = Awaited<ReturnType<typeof outboxFixture>>

const refusal = (code: string) => (error: unknown) => error instanceof OutboxError && error.code === code

test('reviewed email addressing reaches the selected mailbox on send now and after scheduling', async (t) => {
  const f = await outboxFixture(t)
  const encryptionSecret = 'outbox-mailbox-test-key'
  const mailbox = await f.prisma.mailboxConnection.create({ data: {
    address: 'other@example.test', imapHost: 'imap.example.test', imapPort: 993, label: 'Other',
    organizationId: f.organization.id, smtpHost: 'smtp.example.test', smtpPort: 587, status: 'active',
    teamId: f.team.id, username: 'other@example.test',
  } })
  await f.prisma.mailboxConnectionCredential.create({ data: {
    connectionId: mailbox.id,
    secretCiphertext: sealSecret(encryptionSecret, 'fixture-only-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
  } })
  const sender = await f.prisma.commsEndpoint.create({ data: {
    address: mailbox.address, externalAccountId: mailbox.id, label: 'Other', mailboxConnectionId: mailbox.id,
    organizationId: f.organization.id, provider: 'email', status: 'active', teamId: f.team.id,
  } })
  const prepared = await f.prepare([f.message('original@example.test'), f.message('later@example.test')])
  const first = prepared.created.find(({ address }) => address === 'original@example.test')
  const later = prepared.created.find(({ address }) => address === 'later@example.test')
  assert.ok(first && later)
  const message = { body: 'Hello!', subject: 'Tasting', senderEndpointId: sender.id,
    to: 'Sarah@example.test, jo@example.test', cc: 'copy@example.test', trackOpens: false }
  const save = (draft: typeof message) => f.prisma.$transaction((tx) => updateOutboxItemMessage(tx, f.scope(),
    first.id, { expectedRevision: 0, message: draft }))
  await assert.rejects(save(message), refusal('OUTBOX_SENDER_UNAVAILABLE'))
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: sender.id, grantedByUserId: f.reviewer.id,
    role: 'responder', userId: f.reviewer.id } })
  await assert.rejects(f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), first.id,
    { expectedRevision: 0, message: { ...message, cc: 'invalid' } })), refusal('OUTBOX_RECIPIENTS_INVALID'))
  await save(message)
  await assert.rejects(f.prisma.outboxItem.update({ where: { id: first.id }, data: {
    status: 'sending', sendKey: randomUUID(),
  } }), /outbox_email_addressing_claim/u, 'a claim from an older worker cannot send revised addressing')
  const immediate = await f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), first.id,
    { expectedRevision: 1, message: { body: message.body, subject: message.subject } }))

  const now = new Date()
  const sendAt = new Date(now.getTime() + 60_000)
  const { scheduleId } = await f.prisma.$transaction((tx) => scheduleOutboxItem(tx, f.scope(), later.id,
    { actor: f.actor, expectedRevision: 0, message, now, sendAt }, f.capture))
  const scheduled = await f.prisma.$transaction((tx) => claimScheduledOutboxSend(tx,
    { itemId: later.id, now: sendAt, scheduleId }))
  assert.ok(scheduled)

  const sent: Array<{ fromAddress: string; to: string[]; cc?: string[] }> = []
  const email: ConnectedMailDeps = { encryptionSecret, threadTokenSecret: 'outbox-test',
    sendMailbox: async (endpoints, { to, cc }) => { sent.push({ fromAddress: endpoints.address, to, cc }) } }
  for (const claim of [immediate, scheduled]) {
    const answer = await sendOutboxClaim(f.prisma, claim, { authorize: async () => true, email, sms: null })
    assert.deepEqual(answer, { kind: 'sent' })
    assert.equal((await settleOutboxSend(f.prisma, claim, answer)).status, 'sent')
  }
  assert.deepEqual(sent, Array.from({ length: 2 }, () => ({
    fromAddress: mailbox.address, to: ['sarah@example.test', 'jo@example.test'], cc: ['copy@example.test'],
  })))
  const saved = await loadOutboxItem(f.prisma, f.scope(), first.id)
  assert.equal(saved.recipientAddress, 'original@example.test')
  assert.equal(saved.emailTo, 'sarah@example.test, jo@example.test')
  assert.equal(saved.trackOpens, false)
  assert.equal((await loadOutboxItem(f.prisma, f.scope(), later.id)).trackOpens, false)

  await f.prisma.outboxItem.update({ where: { id: first.id }, data: { deliveryReport: 'failed_full' } })
  await f.prisma.outboxItem.update({ where: { id: later.id }, data: { deliveryReport: 'delivered' } })
  const failures = await listOutboxItems(f.prisma, f.scope(), { view: 'sent', delivery: 'bounced' }, { limit: 1 })
  assert.deepEqual(failures.rows.map(({ id }) => id), [first.id])
  assert.equal(failures.truncated, false)
  const delivered = await listOutboxItems(f.prisma, f.scope(), { view: 'sent', delivery: 'delivered' })
  assert.deepEqual(delivered.rows.map(({ id }) => id), [later.id])

  const contactScope = { organizationId: f.organization.id, teamId: f.team.id }
  const contact = await f.prisma.commsContact.create({ data: contactScope })
  const identity = await f.prisma.commsContactIdentity.create({ data: {
    ...contactScope, contactId: contact.id, provider: 'email', senderKey: 'sarah@example.test',
    firstSeenAt: now, lastSeenAt: now,
  } })
  const forContact = await listOutboxItems(f.prisma, f.scope(), { delivery: 'bounced', contactId: identity.contactId })
  assert.deepEqual(forContact.rows.map(({ id }) => id), [first.id])
  const originalContact = await f.prisma.commsContact.create({ data: contactScope })
  await f.prisma.commsContactIdentity.create({ data: {
    ...contactScope, contactId: originalContact.id, provider: 'email', senderKey: 'original@example.test',
    firstSeenAt: now, lastSeenAt: now,
  } })
  const forOriginalContact = await listOutboxItems(f.prisma, f.scope(),
    { delivery: 'bounced', contactId: originalContact.id })
  assert.deepEqual(forOriginalContact.rows, [])
})

/** A conversation and the message a sender would have written under the key, in the given delivery state. */
const messageUnder = async (f: Fixture, sendKey: string, deliveryState: 'sent' | 'failed' | 'delivery_unknown') => {
  const conversation = await f.prisma.commsConversation.create({ data: { organizationId: f.organization.id,
    topic: 'sarah@crown.example' } })
  return f.prisma.commsMessage.create({ data: { body: 'Hi', clientRequestId: sendKey,
    conversationId: conversation.id, deliveryState, kind: 'outbound', occurredAt: new Date() } })
}

test('an agent prepares one message per address; a second call adds to the same request without repeats',
  async (t) => {
    const f = await outboxFixture(t)
    const runId = randomUUID()
    const first = await f.prepare([f.message('Sarah@Crown.example'), f.message('sarah@crown.example'),
      f.message('jo@bell.example')], { runId })
    assert.equal(first.request.created, true)
    assert.deepEqual(first.created.map((row) => row.address).sort(), ['jo@bell.example', 'sarah@crown.example'])
    assert.deepEqual(first.duplicates, ['sarah@crown.example'], 'the same address twice in one call is one message')
    const again = await f.prepare([f.message('jo@bell.example'), f.message('priya@redlion.example')], { runId })
    assert.equal(again.request.id, first.request.id, 'the same run and title add to one request')
    assert.equal(again.request.created, false)
    assert.deepEqual(again.duplicates, ['jo@bell.example'])
    const added = await f.prepare([f.message('mark@ship.example')], { requestId: first.request.id })
    assert.equal(added.created.length, 1)
    const items = await f.prisma.outboxItem.findMany({ where: { requestId: first.request.id } })
    assert.equal(items.length, 4)
    assert.ok(items.every((item) => item.status === 'to_review' && item.body === item.agentBody))
  })

test('what cannot be sent is refused with a reason, and the rest is still prepared', async (t) => {
  const f = await outboxFixture(t)
  const texts = await f.prepare([
    f.message('07700 900877'),
    f.message('+44 (0)7700-900877', { subject: undefined }),
    f.message('+447700900412', { body: 'x'.repeat(1_601), subject: undefined }),
    f.message('+447700900413', { findings: [{ evidenceId: 'missing', text: 'Has a guest line' }] }),
    f.message('+447700900414', { sendAt: new Date(Date.now() - 60_000).toISOString() }),
  ], { channel: 'sms' })
  assert.deepEqual(texts.created.map((row) => row.address), ['+447700900877'], 'one number, written two ways')
  assert.equal(texts.refused.length, 4)
  assert.match(texts.refused[0]!.reason, /international form/u)
  assert.match(texts.refused.map((row) => row.reason).join('|'), /1600 characters/u)
  assert.match(texts.refused.map((row) => row.reason).join('|'), /evidence "missing"/u)
  assert.match(texts.refused.map((row) => row.reason).join('|'), /sendAt has passed/u)
  const mail = await f.prepare([f.message('not an address'), f.message('jo@bell.example', { subject: ' ' })])
  assert.equal(mail.created.length, 0)
  assert.match(mail.refused.map((row) => row.reason).join('|'), /not an email address.*subject/su)
  const sms = await f.prisma.outboxItem.findFirstOrThrow({ where: { requestId: texts.request.id } })
  assert.equal(sms.subject, null, 'a text carries no subject')
})

test('every team member reads an item; only people answering on the channel and the asker change it',
  async (t) => {
    const f = await outboxFixture(t)
    const prepared = await f.prepare([f.message('sarah@crown.example')])
    const id = prepared.created[0]!.id
    await loadOutboxItem(f.prisma, f.scope(), id)
    await loadOutboxItem(f.prisma, f.scope(f.requester.id), id)
    await loadOutboxItem(f.prisma, f.scope(f.teammate.id), id)
    await assert.rejects(loadOutboxItem(f.prisma, f.scope(f.reviewer.id, f.otherTeam.id), id),
      refusal('OUTBOX_ITEM_NOT_FOUND'), 'another team answers as a missing item')
    assert.equal((await outboxSummary(f.prisma, f.scope(f.teammate.id))).counts.to_review, 1)
    const listed = await listOutboxItems(f.prisma, f.scope(f.teammate.id), { view: 'to_review' })
    assert.deepEqual(listed.rows.map((row) => row.id), [id], 'a member without a grant reads the list')
    await assert.rejects(f.prisma.$transaction((tx) => skipOutboxItem(tx, f.scope(f.teammate.id), id, 0)),
      refusal('OUTBOX_NOT_AUTHORIZED'), 'reading is not answering')
    await assert.rejects(f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(f.teammate.id), id,
      { expectedRevision: 0, message: { body: 'Hi', subject: 'Hi' } })), refusal('OUTBOX_NOT_AUTHORIZED'),
    'nor sending')
    const summary = await outboxSummary(f.prisma, f.scope())
    assert.equal(summary.counts.to_review, 1)
    assert.deepEqual(summary.requests.map((request) => request.waiting), [1])
    const view = await outboxRequestView(f.prisma, f.scope(f.teammate.id), prepared.request.id)
    assert.equal(view.counts.to_review, 1)
  })

test('every answer names the revision it saw and moves the item one step', async (t) => {
  const f = await outboxFixture(t)
  const prepared = await f.prepare([f.message('sarah@crown.example'), f.message('jo@bell.example')])
  const [first, second] = prepared.created.map((row) => row.id)
  await f.prisma.$transaction((tx) => updateOutboxItemMessage(tx, f.scope(), first!, { expectedRevision: 0,
    message: { body: 'Ahoj Sarah, ochutnávka?', subject: 'Pivo z Mill Lane' } }))
  await assert.rejects(f.prisma.$transaction((tx) => updateOutboxItemMessage(tx, f.scope(), first!, {
    expectedRevision: 0, message: { body: 'stale', subject: 'stale' } })), refusal('OUTBOX_REVISION_CONFLICT'))
  const edited = await loadOutboxItem(f.prisma, f.scope(), first!)
  assert.equal(edited.subject, 'Pivo z Mill Lane')
  assert.equal(edited.agentSubject, 'A guest ale from up the road', 'the agent’s version is kept')
  await f.prisma.$transaction((tx) => skipOutboxItem(tx, f.scope(), second!, 0))
  await assert.rejects(f.prisma.$transaction((tx) => skipOutboxItem(tx, f.scope(), second!, 1)),
    refusal('OUTBOX_NOT_ANSWERABLE'))
  await f.prisma.$transaction((tx) => restoreOutboxItem(tx, f.scope(), second!, 1))
  assert.equal((await loadOutboxItem(f.prisma, f.scope(), second!)).status, 'to_review')
})

test('a note sent back with every waiting message reaches the agent, and its rewrite returns for review',
  async (t) => {
    const f = await outboxFixture(t)
    const prepared = await f.prepare([f.message('sarah@crown.example'), f.message('jo@bell.example'),
      f.message('priya@redlion.example')])
    const [first, second, third] = prepared.created.map((row) => row.id)
    await f.prisma.$transaction((tx) => skipOutboxItem(tx, f.scope(), third!, 0))
    const sent = await f.prisma.$transaction((tx) => sendBackOutboxItems(tx, f.scope(), first!, {
      everyWaiting: true, expectedRevision: 0, note: "Don't quote the price — invite them to a tasting." }))
    assert.deepEqual([...sent.itemIds].sort(), [first!, second!].sort(), 'a skipped message is not sent back')
    const scope = { agentId: f.agent.id, organizationId: f.organization.id, teamId: f.team.id }
    const { rows: waiting } = await listOutboxItems(f.prisma, scope, { view: 'with_agent' }, {
      readable: outboxAgentReadableWhere({ ...scope, endpointIds: [] }) })
    assert.equal(waiting.length, 2, 'the agent reads the requests it made, even without a channel row')
    assert.ok(waiting.every((row) => row.sentBackNote?.startsWith("Don't quote")))
    const other = await f.prisma.agent.create({ data: { name: 'Someone else', organizationId: f.organization.id } })
    const stranger = await f.prisma.$transaction((tx) => reviseOutboxItems(tx, { ...scope, agentId: other.id },
      [{ body: 'Hijacked', itemId: first!, subject: 'x' }], new Date()))
    assert.deepEqual(stranger.revised, [], 'another agent cannot rewrite these')
    const revised = await f.prisma.$transaction((tx) => reviseOutboxItems(tx, scope, [
      { body: 'Hi Sarah, could we bring a few for a tasting?', itemId: first!, subject: 'A tasting at the Crown' },
      { body: 'No subject', itemId: second! },
      { body: 'Again', itemId: third!, subject: 'Skipped one' },
    ], new Date()))
    assert.deepEqual(revised.revised, [first!])
    assert.deepEqual(revised.refused.map((row) => row.itemId).sort(), [second!, third!].sort())
    const back = await loadOutboxItem(f.prisma, f.scope(), first!)
    assert.equal(back.status, 'to_review')
    assert.ok(back.rewrittenAt)
    assert.equal(back.agentSubject, 'A tasting at the Crown')
    assert.ok(back.sentBackNote, 'the note stays beside the rewrite')
  })

test('scheduling fixes the words, captures the sender and queues one job for that moment', async (t) => {
  const f = await outboxFixture(t)
  const prepared = await f.prepare([f.message('sarah@crown.example')])
  const id = prepared.created[0]!.id
  const now = new Date()
  const schedule = (sendAt: Date, expectedRevision: number, scope = f.scope()) =>
    f.prisma.$transaction((tx) => scheduleOutboxItem(tx, scope, id, { actor: f.actor, expectedRevision,
      message: { body: 'Hi Sarah', subject: 'Tuesday tasting' }, now, sendAt }, f.capture))
  await assert.rejects(schedule(new Date(now.getTime() - 1_000), 0), refusal('OUTBOX_SCHEDULE_IN_PAST'))
  await assert.rejects(schedule(new Date(now.getTime() + 91 * 86_400_000), 0), refusal('OUTBOX_SCHEDULE_TOO_FAR'))
  await assert.rejects(schedule(new Date(now.getTime() + 3_600_000), 0, f.scope(f.requester.id)),
    refusal('OUTBOX_SENDER_UNAVAILABLE'), 'the requester reads it but holds no grant to send')
  const sendAt = new Date(now.getTime() + 3_600_000)
  const { scheduleId } = await schedule(sendAt, 0)
  const row = await loadOutboxItem(f.prisma, f.scope(), id)
  assert.equal(row.status, 'scheduled')
  assert.equal(row.subject, 'Tuesday tasting')
  assert.deepEqual(row.scheduleAuthority, { fixture: 'origin' })
  const job = await f.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey:
    `outbox-send:${id}:${scheduleId}:scheduled` } })
  assert.equal(job.enqueuedAt.getTime(), sendAt.getTime())
  assert.equal(await f.prisma.$transaction((tx) => claimScheduledOutboxSend(tx, { itemId: id, now, scheduleId })),
    null, 'not before its time')
  await f.prisma.$transaction((tx) => unscheduleOutboxItem(tx, f.scope(), id, row.revision))
  const back = await loadOutboxItem(f.prisma, f.scope(), id)
  assert.equal(back.status, 'to_review')
  assert.equal(back.scheduleAuthority, null, 'a cancelled schedule keeps no authority')
  assert.equal(await f.prisma.$transaction((tx) => claimScheduledOutboxSend(tx, { itemId: id,
    now: new Date(sendAt.getTime() + 1), scheduleId })), null, 'the old job finds nothing to send')
})

test('a send settles from the message its key left: one that may have left is sent, none goes back to review',
  async (t) => {
    const f = await outboxFixture(t)
    const prepared = await f.prepare([f.message('sarah@crown.example'), f.message('jo@bell.example'),
      f.message('priya@redlion.example')])
    const [left, refused, failed] = prepared.created.map((row) => row.id)
    const claim = (id: string) => f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), id, {
      expectedRevision: 0, message: { body: 'Hi', subject: 'Hello' } }))

    const first = await claim(left!)
    await assert.rejects(claim(left!), refusal('OUTBOX_NOT_ANSWERABLE'), 'a message is claimed once')
    const message = await messageUnder(f, first.sendKey, 'delivery_unknown')
    const sent = await settleOutboxSend(f.prisma, first, { code: 'DELIVERY_UNKNOWN', kind: 'refused' })
    assert.deepEqual(sent, { conversationId: message.conversationId, status: 'sent' },
      'an uncertain delivery is never offered again')
    assert.equal((await loadOutboxItem(f.prisma, f.scope(), left!)).messageId, message.id)

    const second = await claim(refused!)
    const back = await settleOutboxSend(f.prisma, second, { code: 'BILLING_SMS_INSUFFICIENT_CREDITS', kind: 'refused' })
    assert.deepEqual(back, { failure: 'credits', status: 'to_review' })
    const row = await loadOutboxItem(f.prisma, f.scope(), refused!)
    assert.equal(row.sendKey, null, 'the next attempt gets a fresh key')
    assert.equal(row.failureCode, 'credits')

    const third = await claim(failed!)
    await messageUnder(f, third.sendKey, 'failed')
    assert.deepEqual(await settleOutboxSend(f.prisma, third, { code: 'PROVIDER_REJECTED', kind: 'refused' }),
      { failure: 'rejected', status: 'to_review' })
    assert.deepEqual(await settleOutboxSend(f.prisma, third, { kind: 'sent' }), { status: 'stale' },
      'a second settlement writes nothing')
    assert.equal(outboxFailureFor({ kind: 'held' }), 'held')
  })

test('a scheduled send with a passing fault waits; a stopped process’s claim is settled as interrupted',
  async (t) => {
    const f = await outboxFixture(t)
    const prepared = await f.prepare([f.message('sarah@crown.example'), f.message('jo@bell.example')])
    const [passing, stopped] = prepared.created.map((row) => row.id)
    const now = new Date()
    const schedule = (id: string) => f.prisma.$transaction((tx) => scheduleOutboxItem(tx, f.scope(), id, {
      actor: f.actor, expectedRevision: 0, message: { body: 'Hi', subject: 'Hello' }, now,
      sendAt: new Date(now.getTime() + 60_000) }, f.capture))
    const { scheduleId } = await schedule(passing!)
    const due = new Date(now.getTime() + 120_000)
    const claim = await f.prisma.$transaction((tx) => claimScheduledOutboxSend(tx, { itemId: passing!, now: due,
      scheduleId }))
    assert.ok(claim)
    assert.deepEqual(await settleOutboxSend(f.prisma, claim, { code: 'PREPAID_UNAVAILABLE', kind: 'refused' }, due),
      { failure: 'sender', status: 'scheduled' })
    assert.equal((await loadOutboxItem(f.prisma, f.scope(), passing!)).scheduleId, scheduleId)

    await f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), stopped!, { expectedRevision: 0,
      message: { body: 'Hi', subject: 'Hello' } }))
    await f.prisma.outboxItem.update({ where: { id: stopped! },
      data: { claimedAt: new Date(now.getTime() - 300_000) } })
    assert.ok(await settleStaleOutboxClaims(f.prisma, now) >= 1)
    const row = await loadOutboxItem(f.prisma, f.scope(), stopped!)
    assert.equal(row.status, 'to_review')
    assert.equal(row.failureCode, 'interrupted')
    const list = await listOutboxItems(f.prisma, f.scope(), { view: 'scheduled' })
    assert.deepEqual(list.rows.map((item) => item.id), [passing!])
  })

test('a structured report matches its mailbox attempt and recipient even before send settlement', async (t) => {
  const f = await outboxFixture(t)
  const mail = f.message('pub@example.test')
  const prepared = await f.prepare([mail])
  const id = prepared.created[0]!.id
  const claim = await f.prisma.$transaction((tx) => claimOutboxItemForSend(tx, f.scope(), id,
    { expectedRevision: 0, message: { body: mail.body, subject: mail.subject } }))
  const box = await f.prisma.mailboxConnection.create({ data: { address: f.email.address, imapHost: 'imap.example',
    imapPort: 993, label: 'Desk', organizationId: f.organization.id, smtpHost: 'smtp.example', smtpPort: 587,
    status: 'active', teamId: f.team.id, username: f.email.address } })
  const originalMessageId = claim.sendKey + '@example.test'
  await f.prisma.mailboxSendAction.create({ data: { id: claim.sendKey, organizationId: f.organization.id,
    ownerUserId: f.reviewer.id, connectionId: box.id, clientRequestId: claim.sendKey,
    contentFingerprint: 'fixture', messageId: originalMessageId } })
  const report = async (action: string, status: string, recipient = 'PUB@EXAMPLE.TEST',
    messageId = originalMessageId) => {
    await f.prisma.$transaction((tx) => recordOutboxDeliveryReport(tx, { connectionId: box.id,
      endpointId: f.email.id, teamId: f.team.id, report: { action, status, finalRecipient: recipient,
        originalMessageId: messageId, diagnostic: null } }))
    return (await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })).deliveryReport
  }
  assert.equal(await report('failed', '5.1.1', 'forward@example.test'), null)
  assert.equal(await report('failed', '5.1.1', mail.to.address, 'different@example.test'), null)
  assert.equal(await report('failed', '2.0.0'), null)
  assert.equal(await report('delayed', '4.2.2'), 'delayed')
  assert.equal(await report('delivered', '2.0.0'), 'delivered')
  const suppression = { teamId: f.team.id, kind: 'bounced' }
  assert.equal(await f.prisma.newsletterSuppression.count({ where: suppression }), 0)
  assert.equal(await report('failed', '5.1.1'), 'failed_address')
  assert.equal(await report('delayed', '4.2.2'), 'failed_address')
  assert.equal(await f.prisma.newsletterSuppression.count({ where: suppression }), 1)
  assert.equal((await f.prepare([mail])).created.length, 0)
  // Simulate a report from before Outbox wrote the shared suppression list.
  await f.prisma.newsletterSuppression.deleteMany({ where: suppression })
  assert.deepEqual((await f.prepare([mail])).refused.map(row => row.address), [mail.to.address])
})

test('content checkpoints serialize editors, replay their own retries and freeze the reviewed send', async (t) => {
  const f = await outboxFixture(t)
  const [prepared] = (await f.prepare([f.message('history@example.test')])).created
  const id = prepared!.id
  const session = randomUUID()
  const edit = (body: string, expectedRevision: number, editSession = session, actor = f.reviewer.id) =>
    f.prisma.$transaction(tx => updateOutboxItemMessage(tx, f.scope(actor), id, {
      expectedRevision, editSession, message: { body, subject: 'History' },
    }))
  const checkpoints = () => f.prisma.outboxItemVersion.findMany({ where: { itemId: id }, orderBy: { version: 'asc' } })
  await Promise.all([edit('First', 0), edit('First', 0)])
  await assert.rejects(edit('Reused key', 0), refusal('OUTBOX_REVISION_CONFLICT'))
  await assert.rejects(edit('No permission', 1, session, f.teammate.id), refusal('OUTBOX_NOT_AUTHORIZED'))
  const race = await Promise.allSettled([edit('First continued', 1), edit('Competing change', 1)])
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1)
  const current = await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })
  assert.equal(current.revision, 2)
  assert.equal(current.contentVersion, 2)
  assert.deepEqual((await checkpoints()).map(row => [row.version, row.authorId]), [[1, f.agent.id]])
  await edit('Second editor', 2, session, f.requester.id)
  assert.equal((await checkpoints())[1]?.body, current.body)
  const claim = await f.prisma.$transaction(tx => claimOutboxItemForSend(tx, f.scope(), id, {
    expectedRevision: 3, message: { body: 'Final', subject: 'History', cc: 'copy@example.test' },
  }))
  const final = (await checkpoints()).at(-1)!
  assert.equal(final.version, 4)
  assert.deepEqual([final.body, final.to, final.cc, final.authorId], [
    'Final', 'history@example.test', 'copy@example.test', f.reviewer.id,
  ])
  await assert.rejects(f.prisma.outboxItemVersion.update({ where: { itemId_version: { itemId: id, version: 1 } },
    data: { body: 'corrupt' } }))
  await assert.rejects(f.prisma.outboxItem.update({ where: { id }, data: { body: 'unreviewed' } }))
  await settleOutboxSend(f.prisma, claim, { kind: 'refused', code: 'sender' })
  const reopened = await f.prisma.outboxItem.findUniqueOrThrow({ where: { id } })
  assert.equal(reopened.status, 'to_review')
  await edit('After failed send', reopened.revision)
  assert.equal((await checkpoints()).find(row => row.version === final.version)?.body, 'Final')
})

test('first contact rechecks all reviewed recipients before scheduling and after claim', async t => {
  const f = await outboxFixture(t)
  const { created } = await f.prepare([f.message('first@example.test')])
  const id = created[0]!.id
  const now = new Date()
  const schedule = (cc: string) => f.prisma.$transaction(tx => scheduleOutboxItem(tx, f.scope(), id, {
    actor: f.actor, expectedRevision: 0, message: { body: 'Hi', subject: 'Hello', cc }, now,
    sendAt: new Date(now.getTime() + 60_000) }, f.capture))
  const scope = { teamId: f.team.id, organizationId: f.organization.id, listId: null }
  await addNewsletterSuppression(f.prisma, { ...scope, email: 'copy@example.test', kind: 'bounced' })
  const mixed = await f.prepare([f.message('COPY@example.test'), f.message('eligible@example.test')])
  assert.deepEqual(mixed.created.map(row => row.address), ['eligible@example.test'])
  assert.deepEqual(mixed.refused.map(row => row.address), ['copy@example.test'])
  await assert.rejects(schedule('Copy@example.test'), { code: 'OUTBOX_SEND_FAILED', details: { failure: 'address' } })
  const { scheduleId } = await schedule('other@example.test')
  const claim = await f.prisma.$transaction(tx => claimScheduledOutboxSend(tx, { itemId: id, scheduleId,
    now: new Date(now.getTime() + 120_000) }))
  assert.ok(claim)
  await addNewsletterSuppression(f.prisma, { ...scope, email: 'FIRST@example.test', kind: 'unsubscribed' })
  const answer = await sendOutboxClaim(f.prisma, claim, { authorize: async () => true, email: null, sms: null })
  assert.deepEqual(answer, { kind: 'refused', code: 'ADDRESS_INVALID' })
  assert.deepEqual(await settleOutboxSend(f.prisma, claim, answer), { status: 'to_review', failure: 'address' })
  assert.equal(await f.prisma.commsMessage.count({ where: { clientRequestId: claim.sendKey } }), 0)
})
