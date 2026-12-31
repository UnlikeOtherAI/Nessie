import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { MailDialError, SmtpError } from '@nessie/agent-mail'

import { readMailboxDelivery } from '../src/mailbox-delivery.js'
import { dispatchHeldMailboxSend } from '../src/mailbox-held-sends.js'
import { resolveStaleMailboxSendDispatches, sendConnectedMailboxMail } from '../src/mailbox-send-actions.js'
import { dbTest, later, SECRET, withMailbox, type MailboxContext } from './mailbox-fixture.js'

/**
 * How one attempt ends (docs/standards/connected-mailboxes/delivery.md): it is
 * written by the attempt that holds the claim, once, with the news for its
 * sender, and nothing that may have left is ever sent again.
 */

const hold = async ({ prisma, actor, connectionId }: MailboxContext) => {
  const { actionId, sendAfter } = await sendConnectedMailboxMail(prisma, actor, connectionId, {
    body: 'Hello', idempotencyKey: randomUUID(), subject: 'Quote', to: ['ada@example.org'], holdMs: 5_000,
  }, { encryptionSecret: SECRET })
  return {
    actionId,
    due: later(sendAfter!, 1),
    read: async () => (await readMailboxDelivery(prisma, actor, connectionId, { actionId })).delivery,
    bell: async () => (await prisma.userAlert.findMany({ where: { eventKey: { startsWith: `mail-delivery:${actionId}` } } }))
      .map(({ metadata }) => (metadata as { outcome: string }).outcome),
  }
}

/** The database as one attempt sees it, failing the writes it is told to. */
const failingWrites = (prisma: PrismaClient, fails: (model: string, args: { data?: unknown }) => boolean) =>
  prisma.$extends({ query: { $allModels: { $allOperations: async ({ model, args, query }) => {
    if (fails(model, args as { data?: unknown })) throw new Error('the database went away')
    return query(args)
  } } } }) as unknown as PrismaClient

const stateOf = (args: { data?: unknown }): unknown => (args.data as { state?: unknown } | undefined)?.state

dbTest('an email its server cannot take right now is tried again before anybody is told', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    const outcome = await dispatchHeldMailboxSend(context.prisma, email.actionId, {
      encryptionSecret: SECRET, now: () => email.due,
      sendMailbox: async () => { throw new SmtpError('Greylisted', 450, 'recipient', false,
        { stage: 'rcpt', reply: '450 4.7.1 Try again in a minute' }) },
    })
    assert.equal(outcome?.status, 'held')
    assert.deepEqual([(await email.read()).state, await email.bell()], ['held', []])
    const sent = await dispatchHeldMailboxSend(context.prisma, email.actionId, {
      encryptionSecret: SECRET, now: () => later(email.due, 31), sendMailbox: async () => {},
    })
    assert.equal(sent?.status, 'sent')
  })
})

dbTest('an email that left while the database was away is never sent a second time', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    let left = 0
    const sendMailbox = async () => { left += 1 }
    const settles = (args: { data?: unknown }) => ['sent', 'delivery_unknown'].includes(String(stateOf(args)))
    await dispatchHeldMailboxSend(
      failingWrites(context.prisma, (model, args) => model === 'MailboxSendAction' && settles(args)),
      email.actionId, { encryptionSecret: SECRET, now: () => email.due, sendMailbox },
    ).catch(() => undefined)
    assert.equal(left, 1)
    assert.equal((await email.read()).state, 'sending', 'its outcome is still open, not a new attempt')
    assert.equal(await dispatchHeldMailboxSend(context.prisma, email.actionId,
      { encryptionSecret: SECRET, now: () => later(email.due, 60), sendMailbox }), null)
    // The sweep for abandoned claims settles it, and its sender hears of it.
    await resolveStaleMailboxSendDispatches(context.prisma, { now: () => later(email.due, 180) })
    assert.deepEqual([(await email.read()).state, await email.bell(), left], ['unknown', ['unknown'], 1])
  })
})

dbTest('an attempt that lost its claim changes nothing and tells nobody', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    const late = async () => {
      // Its answer comes after the sweep has given the claim up.
      await resolveStaleMailboxSendDispatches(context.prisma, { now: () => later(email.due, 180) })
      throw new MailDialError('refused')
    }
    assert.equal(await dispatchHeldMailboxSend(context.prisma, email.actionId,
      { encryptionSecret: SECRET, now: () => email.due, sendMailbox: late }), null)
    assert.deepEqual([(await email.read()).state, await email.bell()], ['unknown', ['unknown']])
  })
})

dbTest('an email its server took after the claim was given up is a sent one', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    // Many recipients or large files: the server says yes after the sweep has called it unknown.
    const slow = async () => {
      await resolveStaleMailboxSendDispatches(context.prisma, { now: () => later(email.due, 180) })
      assert.deepEqual([(await email.read()).state, await email.bell()], ['unknown', ['unknown']])
    }
    const outcome = await dispatchHeldMailboxSend(context.prisma, email.actionId,
      { encryptionSecret: SECRET, now: () => email.due, sendMailbox: slow })
    assert.deepEqual([outcome?.status, (await email.read()).state, await email.bell()], ['sent', 'sent', []])
    const row = await context.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: email.actionId } })
    assert.ok(row.followUpAt && row.sentCopyCiphertext, 'its copy and its return are followed up as for any other')
  })
})

dbTest('an email is not given up without its sender being told', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    await dispatchHeldMailboxSend(failingWrites(context.prisma, (model) => model === 'UserAlert'), email.actionId, {
      encryptionSecret: SECRET, now: () => email.due,
      sendMailbox: async () => { throw new SmtpError('No such user', 550, 'recipient', false, { stage: 'rcpt' }) },
    }).catch(() => undefined)
    assert.deepEqual([(await email.read()).state, await email.bell()], ['sending', []], 'neither without the other')
    await resolveStaleMailboxSendDispatches(context.prisma, { now: () => later(email.due, 180) })
    assert.deepEqual([(await email.read()).state, await email.bell()], ['unknown', ['unknown']])
  })
})

dbTest('an email whose sender lost the mailbox is given back with the reason', async () => {
  await withMailbox(false, async (context) => {
    const email = await hold(context)
    await context.prisma.mailboxConnection.update({
      where: { id: context.connectionId }, data: { ownershipRevision: { increment: 1 } },
    })
    let left = 0
    const outcome = await dispatchHeldMailboxSend(context.prisma, email.actionId,
      { encryptionSecret: SECRET, now: () => email.due, sendMailbox: async () => { left += 1 } })
    assert.deepEqual([outcome?.status, left, await email.bell()], ['ready', 0, ['not_sent']])
    const row = await context.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: email.actionId } })
    assert.deepEqual([row.failureReason, row.heldCiphertext], ['access_ended', null])
  })
})
