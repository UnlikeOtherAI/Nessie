import assert from 'node:assert/strict'
import test from 'node:test'

import { MailDialError } from '../src/dial.js'
import { mailReasonFromSendFailure, mailReasonFromStatus } from '../src/delivery-reason.js'
import { failedRecipients } from '../src/delivery-report.js'
import { SmtpError } from '../src/smtp.js'

test('a status says why, whatever language the server writes in', () => {
  const reasons = Object.entries({
    '5.1.1': 'address_not_found', '5.1.6': 'address_not_found', '5.2.1': 'address_not_found',
    '5.1.2': 'domain_not_found', '5.1.10': 'domain_not_found', '5.4.4': 'domain_not_found',
    '5.2.2': 'mailbox_full', '4.2.2': 'mailbox_full', '5.3.4': 'message_too_large', '5.2.3': 'message_too_large',
    '5.7.1': 'blocked', '5.7.26': 'blocked', '5.1.8': 'blocked',
    '4.4.1': 'gave_up', '5.4.7': 'gave_up', '4.4.7': 'gave_up', '5.0.0': 'refused', '5.5.4': 'refused',
  })
  for (const [status, reason] of reasons) assert.equal(mailReasonFromStatus(status), reason, status)
  assert.equal(mailReasonFromStatus(null), 'refused')
})

test('the sending server’s own refusal carries its reason and its answer', () => {
  const refusal = new SmtpError('refused', 550, 'recipient', false,
    { stage: 'rcpt', enhanced: '5.1.1', reply: '550 5.1.1 Neznámý příjemce' })
  assert.deepEqual(mailReasonFromSendFailure(refusal), {
    detail: '550 5.1.1 Neznámý příjemce', reason: 'address_not_found',
  })
  assert.equal(mailReasonFromSendFailure(new SmtpError('sign in', 535, 'auth')).reason, 'sign_in')
  assert.equal(mailReasonFromSendFailure(new SmtpError('size', 552, 'size')).reason, 'message_too_large')
  assert.equal(mailReasonFromSendFailure(new SmtpError('later', 451, 'transient')).reason, 'server_unreachable')
  assert.equal(mailReasonFromSendFailure(new MailDialError('nobody there', 'unreachable')).reason, 'server_unreachable')
})

test('what another server wrote is kept as text a record can hold', () => {
  const refusal = new SmtpError('refused', 550, 'recipient', false,
    { stage: 'rcpt', reply: `550 No\u0000 such\u0007 user ${'😀'.repeat(400)}` })
  const { detail } = mailReasonFromSendFailure(refusal)
  assert.match(detail!, /^550 No such user 😀/)
  assert.ok(detail!.length <= 500 && detail!.isWellFormed(), 'cut between characters, never inside one')
  const [failed] = failedRecipients(['Original-Recipient: rfc822; ' + 'a'.repeat(330) + '@example.test',
    'Final-Recipient: rfc822; eva@example.test', 'Action: failed', 'Status: 5.1.1',
    'Diagnostic-Code: smtp; 550 \u0000No such user'].join('\r\n'))
  assert.deepEqual(failed, { address: 'eva@example.test', diagnostic: 'smtp; 550 No such user', status: '5.1.1' })
})

test('one notification names every recipient it gave up on, by the address the mail was sent to', () => {
  const status = [
    'Reporting-MTA: dns; mail.acme.example', '',
    'Original-Recipient: rfc822;petra@example.test', 'Final-Recipient: rfc822; old@elsewhere.test',
    'Action: failed', 'Status: 5.1.1', 'Diagnostic-Code: smtp; 550 5.1.1 User unknown', '',
    'Final-Recipient: rfc822; eva@example.test', 'Action: failed', 'Status: 5.2.2', '',
    'Final-Recipient: rfc822; ok@example.test', 'Action: delivered', 'Status: 2.0.0', '',
    'Final-Recipient: rfc822; later@example.test', 'Action: delayed', 'Status: 4.4.1', '',
  ].join('\r\n')
  assert.deepEqual(failedRecipients(status), [
    { address: 'petra@example.test', diagnostic: 'smtp; 550 5.1.1 User unknown', status: '5.1.1' },
    { address: 'eva@example.test', diagnostic: null, status: '5.2.2' },
  ])
})
