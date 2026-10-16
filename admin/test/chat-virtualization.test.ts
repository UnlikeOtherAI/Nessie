import assert from 'node:assert/strict'
import test from 'node:test'
import type { CommsMessage } from '@nessie/schemas'
import { buildVirtualTimeline } from '../src/components/features/comms/timeline-groups'
import { registerVirtualTranscript, virtualTranscriptFor } from '../src/lib/virtual-transcript'

const message = (index: number) => ({ id: `message-${index}`, kind: 'inbound', streamId: 'sms',
  authorLabel: 'Maren', occurredAt: new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
} as CommsMessage)

test('a long author run retains grouping but has one stable virtual row per message', () => {
  const messages = Array.from({ length: 2000 }, (_, index) => message(index))
  const rows = buildVirtualTimeline(messages, 'UTC').filter((row) => row.kind === 'message')
  assert.equal(rows.length, 2000)
  assert.equal(rows.filter((row) => row.first).length, 1)
  assert.equal(rows.filter((row) => row.last).length, 1)
  assert.equal(rows[0]?.message.id, 'message-0')
  assert.equal(rows.at(-1)?.message.id, 'message-1999')
  const afterPrepend = buildVirtualTimeline([message(-1), ...messages], 'UTC')
  assert.deepEqual(afterPrepend.filter((row) => row.kind === 'message').slice(1).map((row) => row.key),
    rows.map((row) => row.key))
})

test('scroll ownership is scoped and an old transcript cannot unregister its replacement', () => {
  const owner = {} as HTMLElement
  let jump = ''
  const first = { scrollToEnd() {}, scrollToKey: () => false }
  const second = { scrollToEnd() {}, scrollToKey: (id: string) => { jump = id; return true } }
  const retireFirst = registerVirtualTranscript(owner, first)
  const retireSecond = registerVirtualTranscript(owner, second)
  retireFirst()
  assert.equal(virtualTranscriptFor(owner)?.scrollToKey('older-message'), true)
  assert.equal(jump, 'older-message')
  assert.equal(virtualTranscriptFor({} as HTMLElement), undefined)
  retireSecond()
  assert.equal(virtualTranscriptFor(owner), undefined)
})
