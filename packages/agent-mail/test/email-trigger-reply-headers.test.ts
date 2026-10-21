import assert from 'node:assert/strict'
import test from 'node:test'
import { parseInboundEmail } from '../src/mime.js'

test('connected reply header facts reject duplicate or multiple From and retain structural loop signals', async () => {
  const base = 'To: business@example.test\r\nMessage-ID: <one@example.test>\r\nSubject: Same subject\r\n'
  const one = await parseInboundEmail('From: Allowed <allowed@example.test>\r\n' + base + '\r\nPlease reply')
  assert.equal(one.fromAddressCount, 1)
  assert.equal(one.fromAddress, 'allowed@example.test')
  const multi = await parseInboundEmail('From: allowed@example.test, attacker@example.test\r\n' + base + '\r\n')
  assert.equal(multi.fromAddressCount, 2)
  const duplicate = await parseInboundEmail('From: allowed@example.test\r\nFrom: attacker@example.test\r\n' + base + '\r\n')
  assert.equal(duplicate.fromAddressCount, 0)
  for (const header of ['Auto-Submitted: auto-replied', 'Precedence: bulk', 'List-ID: <updates.example.test>',
    'Return-Path: <>']) {
    const automated = await parseInboundEmail('From: allowed@example.test\r\n' + base + header + '\r\n\r\n')
    assert.notEqual(automated.classification, 'normal', header)
  }
  const replyTo = await parseInboundEmail('From: allowed@example.test\r\nReply-To: attacker@example.test\r\n'
    + base + '\r\n')
  assert.equal(replyTo.replyToAddress, 'attacker@example.test')
})
