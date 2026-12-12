import assert from 'node:assert/strict'
import test from 'node:test'

import { commsReplyLength, commsReplyLimit, commsReplyWindow } from '../src/comms-reply-window.js'

const HOUR = 60 * 60 * 1000
const lastInboundAt = new Date('2026-09-28T10:00:00.000Z')
const at = (ms: number) => new Date(lastInboundAt.getTime() + ms)

test('email has no window and no limit', () => {
  assert.deepEqual(commsReplyWindow({
    provider: 'email', lastInboundAt, author: 'person', humanAgentTag: true, now: at(100 * HOUR),
  }), { state: 'none', closesAt: null, extended: false })
  assert.equal(commsReplyLimit('email'), null)
})

test('an agent and a person without the tag get 24 hours, and not a second more', () => {
  for (const [author, humanAgentTag] of [['agent', true], ['agent', false], ['person', false]] as const) {
    const open = commsReplyWindow({ provider: 'facebook', lastInboundAt, author, humanAgentTag, now: at(23 * HOUR) })
    assert.deepEqual(open, { state: 'open', closesAt: at(24 * HOUR).toISOString(), extended: false })
    const closed = commsReplyWindow({
      provider: 'instagram', lastInboundAt, author, humanAgentTag, now: at(24 * HOUR + 1000),
    })
    assert.equal(closed.state, 'closed', `${author} with tag ${humanAgentTag}`)
  }
})

test('a person with the Human Agent feature gets 7 days, extended once 24 hours have passed', () => {
  const early = commsReplyWindow({
    provider: 'facebook', lastInboundAt, author: 'person', humanAgentTag: true, now: at(HOUR),
  })
  assert.deepEqual(early, { state: 'open', closesAt: at(7 * 24 * HOUR).toISOString(), extended: false })
  const late = commsReplyWindow({
    provider: 'facebook', lastInboundAt, author: 'person', humanAgentTag: true, now: at(6 * 24 * HOUR),
  })
  assert.deepEqual(late, { state: 'open', closesAt: at(7 * 24 * HOUR).toISOString(), extended: true })
  assert.equal(commsReplyWindow({
    provider: 'facebook', lastInboundAt, author: 'person', humanAgentTag: true, now: at(7 * 24 * HOUR + 1),
  }).state, 'closed')
})

test('a conversation the customer never wrote in has no open window', () => {
  assert.deepEqual(commsReplyWindow({
    provider: 'instagram', lastInboundAt: null, author: 'person', humanAgentTag: true, now: lastInboundAt,
  }), { state: 'closed', closesAt: null, extended: false })
})

test('limits come from the Meta package and count in their own unit', () => {
  assert.deepEqual(commsReplyLimit('facebook'), { unit: 'characters', max: 2000 })
  assert.deepEqual(commsReplyLimit('instagram'), { unit: 'utf8_bytes', max: 1000 })
  const text = 'Dobrý den 👋'
  assert.equal(commsReplyLength('facebook', text), 11, 'characters are code points')
  assert.equal(commsReplyLength('instagram', text), Buffer.byteLength(text, 'utf8'))
})

test('WhatsApp text replies close at 24 hours even with a human agent tag', () => {
  for (const author of ['person', 'agent'] as const) {
    const input = { provider: 'whatsapp', author, humanAgentTag: true, lastInboundAt } as const
    assert.deepEqual(commsReplyWindow({ ...input, now: at(24 * HOUR - 1) }),
      { state: 'open', closesAt: at(24 * HOUR).toISOString(), extended: false })
    assert.equal(commsReplyWindow({ ...input, now: at(24 * HOUR) }).state, 'closed')
    assert.equal(commsReplyWindow({ ...input, lastInboundAt: null, now: at(0) }).state, 'closed')
  }
  assert.deepEqual(commsReplyLimit('whatsapp'), { unit: 'characters', max: 4096 })
})
