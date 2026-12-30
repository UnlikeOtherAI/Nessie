import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { MailDialError, SmtpError, type ImapPart } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { visibleUserAlertWhere } from '@nessie/db'

import { ConnectedMailError } from '../src/connected-mail-core.js'
import { readMailboxDelivery } from '../src/mailbox-delivery.js'
import { sweepDueMailboxSends } from '../src/mailbox-held-sends.js'
import { sendConnectedMailboxMail } from '../src/mailbox-send-actions.js'
import { expectReturnedMail, sweepMailboxFollowUps, type MailboxFollowUpDeps } from '../src/mailbox-send-follow-up.js'
import { UndeliverableRecipientError } from '../src/recipient-domains.js'

/**
 * One email from the moment it is accepted until nothing about it can change
 * (docs/standards/connected-mailboxes/delivery.md): its Undo window, the copy in
 * the Sent folder, its return, and the bell of whoever sent it.
 */

const SECRET = 'mailbox-delivery-secret'
const dbTest = process.env.DATABASE_URL ? test : test.skip

type Email = { messageId: string; text: string; to: string[] }

/** What the mailbox's own server holds: its Sent folder and the notices in its inbox. */
const mailServer = () => {
  const sentFolder: string[] = []
  const notices: { messageId: string; address: string; status: string }[] = []
  let signIns = 0
  const structure = ['text/plain', 'message/delivery-status', 'text/rfc822-headers'].map((contentType, index) => ({
    bytes: 10, charset: null, contentType, encoding: '7bit', filename: null, section: String(index + 1), textKind: null,
  }))
  let folder = ''
  const session = {
    capabilities: async () => new Set(['IMAP4REV1', 'SPECIAL-USE']),
    run: async (parts: ImapPart[]) => {
      const command = parts.map((part) => typeof part === 'string' ? part : part.literal.toString()).join('')
      if (command.startsWith('APPEND ')) sentFolder.push(command)
      return { text: 'OK', untagged: command.startsWith('LIST ')
        ? ['* LIST () "/" "INBOX"', '* LIST (\\Sent) "/" "Sent"'].map((text) => ({ text, literals: [] })) : [] }
    },
    selectFolder: async (name: string) => {
      folder = name
      return { messagesVisible: notices.length, uidNext: notices.length + 1, uidValidity: 1 }
    },
    searchMessageIdUids: async (id: string) => sentFolder.flatMap((mail, index) => mail.includes(id) ? [index + 1] : []),
    searchUids: async () => folder === 'INBOX' ? notices.map((_, index) => index + 1) : [],
    fetchMessages: async (uids: number[]) => uids.map((uid) => ({
      uid, raw: Buffer.from('Subject: Undelivered\r\n\r\n'), flags: [], bodyStructure: structure,
      internalDate: '30-Dec-2026 10:00:30 +0000',
    })),
    fetchBodySection: async (uid: number, section: string) => {
      const notice = notices[uid - 1]!
      return Buffer.from(section === '3' ? `Message-ID: <${notice.messageId}>\r\n\r\n`
        : `Reporting-MTA: dns; mx.example.test\r\n\r\nFinal-Recipient: rfc822; ${notice.address}\r\n`
          + `Action: failed\r\nStatus: ${notice.status}\r\nDiagnostic-Code: smtp; 550 No such user\r\n\r\n`)
    },
  }
  const openMailbox: MailboxFollowUpDeps['openMailbox'] = async (_endpoints, work) => {
    signIns += 1
    await work(session as never)
  }
  return { notices, openMailbox, sentFolder, signIns: () => signIns }
}

const withMailbox = async (
  shared: boolean, work: (context: {
    prisma: PrismaClient; actor: { organizationId: string; teamId: string; userId: string }
    colleague: string; connectionId: string
  }) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mailbox-delivery-${randomUUID()}` } })
  const [sender, colleague] = await Promise.all(['sender', 'colleague'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  assert.ok(sender && colleague)
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    for (const person of [sender, colleague]) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    }
    const connection = await prisma.mailboxConnection.create({ data: {
      organizationId: org.id, ...(shared ? { teamId: team.id } : { ownerUserId: sender.id }), label: 'Office',
      address: 'office@example.test', username: 'office@example.test', status: 'active',
      imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
      smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls',
      credential: { create: { secretCiphertext:
        sealSecret(SECRET, 'stored-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } },
    } })
    await work({ prisma, actor: { organizationId: org.id, teamId: team.id, userId: sender.id },
      colleague: colleague.id, connectionId: connection.id })
  } finally {
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [sender.id, colleague.id] } } })
    await prisma.$disconnect()
  }
}

const later = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1_000)

dbTest('an accepted email leaves once, is filed once, and tells its sender when it comes back', async () => {
  await withMailbox(false, async ({ prisma, actor, colleague, connectionId }) => {
    const left: Email[] = []
    const server = mailServer()
    const sendMailbox = async (_endpoints: unknown, email: Email) => { left.push(email) }
    const key = randomUUID()
    const held = await sendConnectedMailboxMail(prisma, actor, connectionId, {
      body: 'Hello', idempotencyKey: key, subject: 'Quote', to: ['gone@example.org'], bcc: ['office@example.test'],
      holdMs: 5_000,
    }, { encryptionSecret: SECRET, sendMailbox: sendMailbox as never })
    assert.equal(held.status, 'held')
    const read = async (email: Parameters<typeof readMailboxDelivery>[3] = { actionId: held.actionId }) =>
      (await readMailboxDelivery(prisma, actor, connectionId, email)).delivery
    assert.deepEqual([(await read()).state, (await read()).final], ['held', false])

    // Two workers find it due at once: one of them sends it.
    const due = later(held.sendAfter!, 1)
    const deps = { encryptionSecret: SECRET, sendMailbox: sendMailbox as never, now: () => due }
    const outcomes = (await Promise.all([sweepDueMailboxSends(prisma, deps), sweepDueMailboxSends(prisma, deps)])).flat()
    assert.deepEqual(outcomes.map(({ status }) => status), ['sent'])
    assert.equal(left.length, 1)
    const sent = await read({ clientRequestId: key })
    assert.deepEqual([sent.state, sent.final, sent.bounces], ['sent', false, []])
    assert.ok(sent.watchedUntil, 'a return would still change this')

    // Nothing is due before its first look, and two workers looking at once file one copy.
    const sentAt = new Date(sent.sentAt!)
    const follow = (seconds: number) => sweepMailboxFollowUps(prisma, {
      encryptionSecret: SECRET, now: () => later(sentAt, seconds), openMailbox: server.openMailbox,
    })
    await follow(5)
    assert.equal(server.signIns(), 0)
    await Promise.all([follow(21), follow(21)])
    assert.equal(server.signIns(), 1)
    assert.equal(server.sentFolder.length, 1)
    assert.match(server.sentFolder[0]!, /^APPEND Sent \(\\Seen\)/)
    assert.match(server.sentFolder[0]!, new RegExp(`Message-ID: <${left[0]!.messageId}>`))
    assert.match(server.sentFolder[0]!, /Bcc: office@example\.test/)
    const stored = await prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: held.actionId } })
    assert.deepEqual([stored.sentCopyCiphertext, stored.heldCiphertext], [null, null], 'no copy outlives its use')
    assert.equal((await read()).state, 'sent')

    // The server returns it. New mail brings the next look forward instead of waiting for its date.
    await follow(61)
    server.notices.push({ messageId: left[0]!.messageId, address: 'gone@example.org', status: '5.1.1' })
    assert.deepEqual(await follow(126), { bounced: [] }, 'its next look is five minutes after the send')
    await prisma.$transaction((tx) => expectReturnedMail(tx, connectionId, later(sentAt, 125)))
    assert.deepEqual(await follow(126), { bounced: [held.actionId] })
    const bounced = await read()
    assert.equal(bounced.state, 'bounced')
    assert.deepEqual(bounced.bounces.map(({ address, reason, detail }) => ({ address, reason, detail })),
      [{ address: 'gone@example.org', reason: 'address_not_found', detail: '550 No such user' }])
    assert.equal(server.sentFolder.length, 1)

    // The bell is the sender's alone, says it once, and names who and why.
    const bell = (userId: string) => prisma.userAlert.findMany({ where: visibleUserAlertWhere({
      organizationId: actor.organizationId, teamId: actor.teamId, userId }) })
    const [alert, ...others] = await bell(actor.userId)
    assert.equal(others.length, 0)
    assert.equal(alert?.kind, 'mail_delivery')
    assert.deepEqual(alert.metadata, { outcome: 'bounced', recipient: 'gone@example.org', reason: 'address_not_found',
      source: 'mailbox', accountId: connectionId, account: 'office@example.test' })
    assert.deepEqual(await bell(colleague), [])
    assert.deepEqual(await follow(6 * 60), { bounced: [] }, 'the same notice is not news again')
    assert.equal((await bell(actor.userId)).length, 1)

    // After six days nobody looks any more, and the answer is final.
    await follow(6 * 24 * 60 * 60)
    assert.equal((await read()).final, true)
    const looks = server.signIns()
    await follow(7 * 24 * 60 * 60)
    assert.equal(server.signIns(), looks)
  })
})

dbTest('an email its server refuses says why, in its status and in the sender’s bell', async () => {
  await withMailbox(true, async ({ prisma, actor, connectionId }) => {
    const attempt = async (error: Error, afterSeconds = 1) => {
      const held = await sendConnectedMailboxMail(prisma, actor, connectionId, {
        body: 'Hello', idempotencyKey: randomUUID(), subject: 'Quote', to: ['ada@example.org'], holdMs: 5_000,
      }, { encryptionSecret: SECRET })
      const now = later(held.sendAfter!, afterSeconds)
      const [outcome] = await sweepDueMailboxSends(prisma, { encryptionSecret: SECRET, now: () => now,
        sendMailbox: async () => { throw error } })
      const { delivery } = await readMailboxDelivery(prisma, actor, connectionId, { actionId: held.actionId })
      const alerts = await prisma.userAlert.findMany({ where: { AND: [
        { eventKey: { startsWith: `mail-delivery:${held.actionId}` } },
        visibleUserAlertWhere({ organizationId: actor.organizationId, teamId: actor.teamId, userId: actor.userId }),
      ] } })
      return { alerts: alerts.map(({ metadata }) => metadata as { outcome: string; recipient: string | null; reason: string | null }),
        delivery, status: outcome?.status }
    }
    const refused = await attempt(new SmtpError('The mail server refused the message', 550, 'recipient', false,
      { stage: 'rcpt', enhanced: '5.1.1', reply: '550 5.1.1 No such user' }))
    assert.equal(refused.status, 'ready')
    assert.deepEqual([refused.delivery.state, refused.delivery.final, refused.delivery.reason, refused.delivery.detail],
      ['not_sent', true, 'address_not_found', '550 5.1.1 No such user'])
    assert.deepEqual(refused.alerts.map(({ outcome, reason, recipient }) => [outcome, reason, recipient]),
      [['not_sent', 'address_not_found', 'ada@example.org']])

    // An unreachable server is tried again before the sender is told.
    const waiting = await attempt(new MailDialError('refused'))
    assert.deepEqual([waiting.status, waiting.delivery.state, waiting.alerts.length], ['held', 'held', 0])
    const gaveUp = await attempt(new MailDialError('refused'), 10 * 60)
    assert.deepEqual([gaveUp.status, gaveUp.delivery.reason], ['ready', 'server_unreachable'])
    assert.equal(gaveUp.alerts[0]?.outcome, 'not_sent')

    // Silence after the message was handed over is said to be unknown, never failed.
    const silent = await attempt(new Error('connection reset'))
    assert.deepEqual([silent.status, silent.delivery.state, silent.delivery.reason], ['delivery_unknown', 'unknown', null])
    assert.deepEqual(silent.alerts.map(({ outcome, recipient }) => [outcome, recipient]), [['unknown', 'ada@example.org']])
  })
})

dbTest('a domain that cannot receive mail is refused before the email is accepted', async () => {
  await withMailbox(false, async ({ prisma, actor, connectionId }) => {
    const missing = Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
    const lookups: string[] = []
    const recipientDomainDns = {
      resolveMx: async (domain: string) => {
        lookups.push(domain)
        if (domain === 'example.org') return [{ exchange: 'mx.example.org', priority: 10 }]
        throw missing
      },
      resolve4: async () => { throw missing },
      resolve6: async () => { throw missing },
    }
    const input = { body: 'Hello', idempotencyKey: randomUUID(), subject: 'Quote', to: ['ada@exmaple.org'], holdMs: 5_000 }
    const send = (to: string[]) => sendConnectedMailboxMail(prisma, actor, connectionId, { ...input, to },
      { encryptionSecret: SECRET, recipientDomainDns: recipientDomainDns as never })
    await assert.rejects(send(['ada@exmaple.org']), (error: unknown) => error instanceof UndeliverableRecipientError
      && error instanceof ConnectedMailError && error.code === 'RECIPIENT_DOMAIN_UNREACHABLE'
      && error.domains[0]?.domain === 'exmaple.org')
    assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId } }), 0)
    // Corrected, the same request goes through; replayed, it is not looked up again.
    assert.equal((await send(['ada@example.org'])).status, 'held')
    const looked = lookups.length
    assert.equal((await send(['ada@example.org'])).replayed, true)
    assert.equal(lookups.length, looked)
  })
})
