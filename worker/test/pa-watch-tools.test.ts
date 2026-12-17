import assert from 'node:assert/strict'
import test from 'node:test'

import { readWatchRequest } from '../src/run/watch-tools.js'

/**
 * `watch_for` refuses a watch that would wake the assistant for every message
 * in an account, before it touches anything (docs/standards/arrival-watches.md).
 */

const base = { label: 'Montage DDR5 replies', instructions: 'Tell me in English; skip out-of-office replies.' }

test('an email watch names its senders or its thread', () => {
  assert.throws(() => readWatchRequest({ ...base, source: 'email' }), /Watching every email/)
  assert.throws(() => readWatchRequest({ ...base, source: 'email', from: ['@montage-tech.cn'], conversationId: 'C1' }),
    /conversationId is for Slack/)
  const byThread = readWatchRequest({ ...base, source: 'email', threadId: '18c2f0a1b2' })
  assert.deepEqual(byThread.from, [])
  assert.equal(byThread.input.threadId, '18c2f0a1b2')
})

test('email senders are lowercased, deduplicated and must be addresses or domains', () => {
  const request = readWatchRequest({ ...base, source: 'email',
    from: ['Wei.Zhang@Montage-Tech.cn', 'wei.zhang@montage-tech.cn', '@Montage-Tech.cn'] })
  assert.deepEqual(request.from, ['wei.zhang@montage-tech.cn', '@montage-tech.cn'])
  assert.throws(() => readWatchRequest({ ...base, source: 'email', from: ['Montage'] }), /these are neither: montage/)
})

test('a Slack watch names a place or senders, and a thread its conversation', () => {
  assert.throws(() => readWatchRequest({ ...base, source: 'slack' }), /Say where the Slack message/)
  assert.throws(() => readWatchRequest({ ...base, source: 'slack', threadId: '1736500000.000100' }),
    /needs its conversationId/)
  assert.throws(() => readWatchRequest({ ...base, source: 'slack', from: ['ana@example.com'] }), /Slack member IDs/)
  assert.deepEqual(readWatchRequest({ ...base, source: 'slack', from: ['U012AB3CD'] }).from, ['U012AB3CD'])
  assert.equal(readWatchRequest({ ...base, source: 'slack', conversationId: 'C0LAUNCH' }).input.conversationId, 'C0LAUNCH')
})

test('the request is bounded: days, senders and unknown fields', () => {
  assert.throws(() => readWatchRequest({ ...base, source: 'email', from: ['@a.com'], days: 91 }))
  assert.throws(() => readWatchRequest({ ...base, source: 'email', from: ['@a.com'], days: 0 }))
  assert.throws(() => readWatchRequest({ ...base, source: 'email',
    from: Array.from({ length: 11 }, (_, index) => `p${index}@a.com`) }))
  assert.throws(() => readWatchRequest({ ...base, source: 'email', from: ['@a.com'], teamWide: true }))
  assert.throws(() => readWatchRequest({ ...base, source: 'teams', from: ['@a.com'] }))
})
