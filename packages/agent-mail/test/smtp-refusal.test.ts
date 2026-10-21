import assert from 'node:assert/strict'
import test from 'node:test'

import { classifySmtpRefusal, statusNamesDeadAddress, type SmtpRefusal } from '../src/smtp-refusal.js'
import type { SmtpStage } from '../src/smtp.js'

/**
 * A refusal is read from its step, its code and its RFC 3463 status. The
 * replies below are ones real submission servers send; the sentence beside
 * each code is left out because nothing reads it.
 */
const cases: Array<[SmtpStage, number, string | null, SmtpRefusal, string]> = [
  ['rcpt', 550, '5.1.1', 'recipientGone', 'no such mailbox'],
  ['rcpt', 550, '5.1.2', 'recipientGone', 'no such domain'],
  ['rcpt', 553, '5.1.3', 'recipientGone', 'not an address'],
  ['rcpt', 551, '5.1.6', 'recipientGone', 'the mailbox moved'],
  ['rcpt', 556, '5.1.10', 'recipientGone', 'a domain that accepts no mail'],
  ['rcpt', 550, '5.2.1', 'recipientGone', 'a mailbox switched off'],

  ['rcpt', 552, '5.2.2', 'recipientUnavailable', 'a full mailbox is not a dead one'],
  ['rcpt', 552, '5.2.3', 'recipientUnavailable', 'too big for this mailbox'],
  ['rcpt', 450, '4.2.1', 'recipientUnavailable', 'receiving mail too quickly'],
  ['rcpt', 452, '4.2.2', 'recipientUnavailable', 'over quota for now'],
  ['rcpt', 450, null, 'recipientUnavailable', 'the bare "mailbox unavailable"'],

  ['rcpt', 550, null, 'recipientRefused', 'a server with no statuses: dead address or a sending limit'],
  ['rcpt', 550, '5.1.90', 'recipientRefused', "a provider's own detail, here a daily recipient limit"],
  ['rcpt', 550, '5.4.5', 'recipientRefused', 'a daily sending quota answered at RCPT'],
  ['rcpt', 550, '5.4.1', 'recipientRefused', 'recipient address rejected: access denied'],
  ['rcpt', 554, '5.7.1', 'recipientRefused', 'refused by policy'],
  ['rcpt', 552, '5.5.3', 'recipientRefused', 'too many recipients'],

  ['rcpt', 450, '4.1.8', 'notNow', "the sender's own domain not found, which Postfix says at RCPT"],
  ['rcpt', 553, '5.1.8', 'notNow', "the sender's domain refused, said of every recipient alike"],
  ['rcpt', 550, '5.1.7', 'notNow', "the sender's address is not an address"],
  ['rcpt', 451, '4.7.1', 'notNow', 'try again later'],
  ['rcpt', 452, '4.5.3', 'notNow', 'too many recipients for now'],
  ['rcpt', 421, '4.7.0', 'notNow', 'rate limited, closing'],
  ['rcpt', 451, null, 'notNow', 'a local error in processing'],

  ['mail', 550, '5.7.60', 'notNow', 'may not send as this sender'],
  ['mail', 451, '4.7.0', 'notNow', 'try again later'],
  ['data', 554, '5.5.1', 'notNow', 'no valid recipients'],
  ['body', 554, '5.2.0', 'notNow', 'submission quota exceeded'],
  ['body', 550, '5.4.5', 'notNow', 'daily sending quota exceeded'],
  ['body', 550, '5.1.1', 'notNow', 'a body refusal is never read as an address'],
  ['body', 552, '5.3.4', 'notNow', 'message too big'],
]

test('a notification is held to the same list of statuses as a reply', () => {
  for (const status of ['5.1.1', '5.1.2', '5.1.3', '5.1.6', '5.1.10', '5.2.1']) {
    assert.equal(statusNamesDeadAddress(status), true, status)
  }
  // A full mailbox, a sender who fails authentication, a provider's own detail, a temporary failure, nothing.
  for (const status of ['5.2.2', '5.7.26', '5.1.90', '5.4.1', '4.1.1', '5.0.0', '', null, undefined]) {
    assert.equal(statusNamesDeadAddress(status), false, String(status))
  }
})

for (const [stage, code, enhanced, expected, why] of cases) {
  test(`${stage} ${code} ${enhanced ?? '(no status)'} is ${expected}: ${why}`, () => {
    assert.equal(classifySmtpRefusal({ code, enhanced, stage }), expected)
  })
}
