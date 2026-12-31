import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { mailBouncesOf, readMailboxDelivery } from '../src/mailbox-delivery.js'
import { sendConnectedMailboxMail } from '../src/mailbox-send-actions.js'
import { sweepMailboxFollowUps } from '../src/mailbox-send-follow-up.js'
import { dbTest, later, mailServer, SECRET, withMailbox, type MailboxContext } from './mailbox-fixture.js'

/** What a mailbox in trouble does to the follow-up of an email that has left it. */

const DAY = 24 * 60 * 60

const sent = async ({ prisma, actor, connectionId }: MailboxContext) => {
  const server = mailServer()
  const { actionId, messageId } = await sendConnectedMailboxMail(prisma, actor, connectionId, {
    body: 'Hello', idempotencyKey: randomUUID(), subject: 'Quote', to: ['gone@example.org'],
  }, { encryptionSecret: SECRET, sendMailbox: async () => {} })
  const read = async () => (await readMailboxDelivery(prisma, actor, connectionId, { actionId })).delivery
  const sentAt = new Date((await read()).sentAt!)
  return {
    actionId, read, server,
    row: () => prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: actionId } }),
    comesBack: () => server.notices.push({ messageId, address: 'gone@example.org', status: '5.1.1' }),
    follow: (seconds: number) => sweepMailboxFollowUps(prisma, {
      encryptionSecret: SECRET, now: () => later(sentAt, seconds), openMailbox: server.openMailbox,
    }),
  }
}

dbTest('a copy the server will not take does not hide that the email came back', async () => {
  await withMailbox(false, async (context) => {
    const email = await sent(context)
    email.comesBack()
    email.server.trouble.append = new Error('timed out')
    assert.deepEqual(await email.follow(21), { bounced: [email.actionId] })
    assert.equal((await email.read()).state, 'bounced')
    // The copy is still owed, and filed once the server takes it.
    email.server.trouble.append = undefined
    await email.follow(61)
    assert.deepEqual([email.server.sentFolder.length, (await email.row()).sentCopyCiphertext], [1, null])
  })
})

dbTest('a mailbox that cannot be read on the last look is looked at again', async () => {
  await withMailbox(false, async (context) => {
    const email = await sent(context)
    await email.follow(21)
    email.comesBack()
    email.server.trouble.connect = new Error('unreachable')
    await email.follow(6 * DAY)
    assert.equal((await email.read()).final, false, 'nobody has looked')
    email.server.trouble.connect = undefined
    assert.deepEqual(await email.follow(6 * DAY + 3_600), { bounced: [email.actionId] })
    assert.equal((await email.read()).final, true)
  })
})

dbTest('a mailbox that stays unreachable is not looked at for ever', async () => {
  await withMailbox(false, async (context) => {
    const email = await sent(context)
    email.server.trouble.connect = new Error('unreachable')
    await email.follow(6 * DAY)
    await email.follow(7 * DAY + 60)
    assert.deepEqual([(await email.read()).final, (await email.row()).sentCopyCiphertext], [true, null])
  })
})

dbTest('a mailbox its owner turned off is not read, and nothing of the email is kept', async () => {
  await withMailbox(false, async (context) => {
    const email = await sent(context)
    await context.prisma.mailboxConnection.update({ where: { id: context.connectionId }, data: { status: 'disabled' } })
    await email.follow(21)
    const { followUpAt, sentCopyCiphertext } = await email.row()
    assert.deepEqual([email.server.signIns(), followUpAt, sentCopyCiphertext], [0, null, null])
  })
})

dbTest('a provider files only what left through its own server', async () => {
  await withMailbox(false, async (context) => {
    await context.prisma.mailboxConnection.update({ where: { id: context.connectionId }, data: {
      imapHost: 'outlook.office365.com', smtpHost: 'smtp.example.test' } })
    const email = await sent(context)
    await email.follow(21)
    assert.equal(email.server.sentFolder.length, 1)
  })
})

test('one unreadable entry does not hide the other recipients an email came back from', async () => {
  const bounce = { address: 'gone@example.org', reason: 'address_not_found', detail: null, reportedAt: '2026-12-30T10:00:00.000Z' }
  assert.deepEqual(mailBouncesOf([{ ...bounce, address: 'x'.repeat(400) }, bounce, null]), [bounce])
  assert.deepEqual(mailBouncesOf('nonsense'), [])
})
