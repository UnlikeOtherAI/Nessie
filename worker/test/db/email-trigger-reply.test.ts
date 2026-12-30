import assert from 'node:assert/strict'
import test from 'node:test'
import { parseInboundEmail, type MailboxMessage } from '@nessie/agent-mail'
import { emailTriggerReplyConsent, replyToEmailTriggerArrival } from '@nessie/team-admin'
import { emailReplyFixture, EMAIL_REPLY_TEST_KEY } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { withSmtp } from './clients-email-smtp-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('private PA replies only to its exact delivered UID, using canonical SMTP once across retries', async t => {
  const f = await emailReplyFixture(t)
  const pending = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request',
    input: { senderAccount: f.source.senderAccount } })
  const consentId = pending.requests[0]!.id
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'approve', consentId, duration: '10m' })
  const run = await f.createRun()
  const original: MailboxMessage = { uid: 10, uidValidity: 7, from: f.correspondent.address,
    fromName: 'Allowed', to: [f.mailbox.address], cc: ['unapproved@example.test'], subject: 'Same subject',
    date: new Date().toISOString(), messageId: 'original-10@example.test', text: 'Update please',
    replyReferences: ['Root@Example.test', 'original-10@example.test'],
    attachments: [], truncated: false, replySafety: { fromAddressCount: 1, replyToAddress: null, classification: 'normal' } }
  await withSmtp(async (sendMailbox, received) => {
    let reads = 0
    let providerFailure: string | null = null
    const deps = { encryptionSecret: EMAIL_REPLY_TEST_KEY,
      sendMailbox: async (...args: Parameters<typeof sendMailbox>) => {
        try { return await sendMailbox(...args) }
        catch (error) { providerFailure = error instanceof Error ? error.message : 'Unknown transport error'; throw error }
      },
      readMailboxMessage: async () => { reads++; return original } }
    const args = { text: 'Projekt je hotový.', message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' } }
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, { ...args,
      message: { ...args.message, uid: 9 } }, deps, async () => {}))
    assert.equal(reads, 0, 'an older same-sender same-subject message is refused before provider reading')
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, { ...args,
      to: ['attacker@example.test'] }, deps, async () => {}))
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, args, { ...deps,
      readMailboxMessage: async () => ({ ...original, from: 'other@example.test' }) }, async () => {}))
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, args, { ...deps,
      readMailboxMessage: async () => ({ ...original,
        replySafety: { ...original.replySafety!, classification: 'bulk' } }) }, async () => {}))
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, args, { ...deps,
      readMailboxMessage: async () => ({ ...original,
        replySafety: { ...original.replySafety!, replyToAddress: 'attacker@example.test' } }) }, async () => {}))
    assert.equal(received.length, 0)
    const first = await replyToEmailTriggerArrival(f.prisma, run, args, deps, async () => {}).catch(error => {
      throw new Error(`Reply failed: ${providerFailure ?? (error instanceof Error ? error.message : 'Unknown error')}`)
    })
    const replay = await replyToEmailTriggerArrival(f.prisma, run, args, deps, async () => {})
    assert.equal(first.status, 'sent')
    assert.equal(replay.status, 'sent')
    assert.equal(received.length, 1)
    const sent = await parseInboundEmail(received[0]!)
    assert.equal(sent.fromAddress, f.mailbox.address)
    assert.deepEqual(sent.toAddresses, [f.correspondent.address])
    assert.deepEqual(sent.ccAddresses, [])
    assert.equal(sent.inReplyTo, original.messageId)
    assert.match(received[0]!, /^References: <Root@Example\.test> <original-10@example\.test>\r?$/m)
    assert.match(received[0]!, /Auto-Submitted: auto-replied/i)
    assert.equal(sent.textBody, args.text)
    await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'revoke', consentId })
    await assert.rejects(replyToEmailTriggerArrival(f.prisma, run, args, deps, async () => {}))
    assert.equal(received.length, 1)
  })
})
