import assert from 'node:assert/strict'
import test from 'node:test'

import { buildOutboundMime, parseInboundEmail } from '../src/mime.js'

test('buildOutboundMime quotes RFC 5322 specials in From display names', async () => {
  const raw = buildOutboundMime({
    fromAddress: 'sender@example.com',
    fromName: 'Executive <ceo@target.example>, Team',
    to: ['recipient@example.com'],
    subject: 'Update',
    text: 'Hello',
    messageId: 'msg-from-quote@example.com',
  })
  const fromLine = raw.split('\r\n').find((line) => line.startsWith('From: '))
  assert.equal(fromLine, 'From: "Executive <ceo@target.example>, Team" <sender@example.com>')

  const parsed = await parseInboundEmail(raw)
  assert.equal(parsed.fromAddress, 'sender@example.com')
  assert.equal(parsed.fromAddressCount, 1)
  assert.equal(parsed.fromName, 'Executive <ceo@target.example>, Team')
})
