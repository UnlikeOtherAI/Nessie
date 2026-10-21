import assert from 'node:assert/strict'
import test from 'node:test'

import { parseDeliveryReport, readDeliveryReport } from '../src/delivery-report.js'
import { parseImapBodyStructure } from '../src/imap-bodystructure.js'

/** A notification's two structured parts, as a Postfix server writes them. */
const STATUS = [
  'Reporting-MTA: dns; mail.acme.test',
  'Arrival-Date: Tue, 13 Oct 2026 09:00:01 +0000 (UTC)',
  '',
  'Final-Recipient: rfc822; petra@example.com',
  'Original-Recipient: rfc822;petra@example.com',
  'Action: failed',
  'Status: 5.1.1',
  'Remote-MTA: dns; mx.example.com',
  'Diagnostic-Code: smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected:',
  '    User unknown in virtual mailbox table',
  '',
].join('\r\n')

const DIAGNOSTIC = 'smtp; 550 5.1.1 <petra@example.com>: Recipient address rejected: User unknown in virtual mailbox table'

const RETURNED = [
  'Return-Path: <hello@acme.test>',
  'From: Acme Coffee <hello@acme.test>',
  'To: petra@example.com',
  'Subject: October news',
  'Message-ID:',
  ' <nl-3F2C1A70-9B4E-4D1A-8C55-0E6F7A8B9C0D@acme.test>',
  'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
  '',
  'Message-ID: <a-quoted-line-in-the-body@elsewhere.test>',
  '',
].join('\r\n')

test('a report is read from its fields and the headers it returns', () => {
  assert.deepEqual(parseDeliveryReport({ returned: RETURNED, status: STATUS }), {
    action: 'failed',
    diagnostic: DIAGNOSTIC,
    finalRecipient: 'petra@example.com',
    originalMessageId: 'nl-3f2c1a70-9b4e-4d1a-8c55-0e6f7a8b9c0d@acme.test',
    status: '5.1.1',
  })
})

test('a server still trying says so, and a report with no returned message names none', () => {
  const delayed = STATUS.replace('Action: failed', 'Action: delayed (will retry until 16 Oct)')
    .replace('Status: 5.1.1', 'Status: 4.4.1 (connection timed out)')
  assert.deepEqual(parseDeliveryReport({ returned: null, status: delayed }), {
    action: 'delayed', diagnostic: DIAGNOSTIC, finalRecipient: 'petra@example.com', originalMessageId: null,
    status: '4.4.1',
  })
  assert.deepEqual(parseDeliveryReport({ returned: 'no headers here', status: 'not a report' }), {
    action: null, diagnostic: null, finalRecipient: null, originalMessageId: null, status: null,
  })
})

test('each recipient is read from its own group, and the one that failed is the one reported', () => {
  // Mail to Petra was forwarded: her own address took it, the forwarding target did not.
  const forwarded = [
    'Reporting-MTA: dns; mx.example.com',
    '',
    'Original-Recipient: rfc822;petra@example.com',
    'Final-Recipient: rfc822; petra@example.com',
    'Action: relayed',
    'Status: 2.0.0',
    '',
    'Original-Recipient: rfc822;petra@example.com',
    'Final-Recipient: RFC822; <Petra.Old@Elsewhere.test>',
    'Action: failed',
    'Status: 5.1.1',
    '',
  ].join('\r\n')
  const report = parseDeliveryReport({ returned: RETURNED, status: forwarded })
  assert.deepEqual([report.action, report.status, report.finalRecipient, report.diagnostic],
    ['failed', '5.1.1', 'petra.old@elsewhere.test', null])
  // An address of a kind this side cannot compare is not taken for one.
  const x400 = parseDeliveryReport({ returned: null, status: 'Final-Recipient: x400; /C=CZ/S=Novak\r\nAction: failed' })
  assert.equal(x400.finalRecipient, null)
})

test('the two parts are found by their types and read by their own sections', async () => {
  const structure = parseImapBodyStructure('* 4 FETCH (UID 7 BODYSTRUCTURE ('
    + '("text" "plain" ("charset" "us-ascii") NIL "Notification" "7bit" 512 12)'
    + '("message" "delivery-status" NIL NIL "Delivery report" "7bit" 420)'
    + '("message" "rfc822" NIL NIL "Undelivered Message" "7bit" 2048 '
    + '("Tue, 13 Oct 2026 09:00:00 +0000" "October news" NIL NIL NIL NIL NIL NIL NIL "<nl-1@acme.test>") '
    + '("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 100 3) 40) '
    + '"report" ("report-type" "delivery-status" "boundary" "b1")))')
  const asked: Array<[number, string, number]> = []
  const session = {
    fetchBodySection: async (uid: number, section: string, maxBytes: number) => {
      asked.push([uid, section, maxBytes])
      return Buffer.from(section === '2' ? STATUS : section === '3' ? RETURNED : 'the paragraph for a person')
    },
  }
  assert.deepEqual(await readDeliveryReport(session, 7, structure), {
    action: 'failed',
    diagnostic: DIAGNOSTIC,
    finalRecipient: 'petra@example.com',
    originalMessageId: 'nl-3f2c1a70-9b4e-4d1a-8c55-0e6f7a8b9c0d@acme.test',
    status: '5.1.1',
  })
  assert.deepEqual(asked.map(([uid, section]) => [uid, section]).sort(), [[7, '2'], [7, '3']])
  assert.ok(asked.every(([, , maxBytes]) => maxBytes <= 16 * 1024), 'a report is fields, never a download')

  // A message with no delivery-status part is not a report, whatever it says.
  assert.equal(await readDeliveryReport(session, 7, structure.filter((part) => part.section !== '2')), null)
})
