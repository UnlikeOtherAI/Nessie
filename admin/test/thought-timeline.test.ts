import assert from 'node:assert/strict'
import test from 'node:test'

import { toThoughtTimeline } from '../src/components/features/channels/thought-timeline'
import type { RunSteeringInputView } from '../src/facades/runs/steering'
import { toThinkingBlocks, type ThinkingEntry, type ThinkingLogEntry } from '../src/facades/threads/thinking'

// The thought-process dialog's record: each message the run read is the
// person's row where it was read, its words from the full log and never from a
// block; the viewer's thought steers the run has not read sit at the foot.

const ME = 'person-me'
const RUN = 'run-1'
const at = (minute: number) => `2026-10-12T10:${String(minute).padStart(2, '0')}:00.000Z`

const live: ThinkingEntry[] = [
  { content: 'Listing the receipts.', id: '1', kind: 'reasoning' },
  { content: 'executor_terminal_run: ls', id: '2', kind: 'tool' },
  { content: '', id: '3', kind: 'message', messageId: null },
  { content: 'Leaving that receipt out.', id: '4', kind: 'reasoning' },
]
const log: ThinkingLogEntry[] = [
  { authorUserId: ME, content: 'Skip the Makita receipt.', createdAt: at(3), id: '3', kind: 'message', messageId: null },
]
const input = (id: string, state: RunSteeringInputView['state'], extra: Partial<RunSteeringInputView> = {}) => ({
  chunkId: null, content: `words ${id}`, createdAt: at(Number(id.slice(-1))), dropReason: null, id, runId: RUN, state,
  ...extra,
}) satisfies RunSteeringInputView

test('a message the run read is the person\'s row where it was read, its words from the log', () => {
  const items = toThoughtTimeline({ blocks: toThinkingBlocks(live), inputs: [], local: [], logEntries: log })
  assert.deepEqual(items.map((item) => item.kind), ['thought', 'thought', 'read', 'thought'])
  assert.deepEqual(items[2], {
    authorAgentId: null, authorUserId: ME, content: 'Skip the Makita receipt.', key: 'message-3', kind: 'read', messageId: null,
  })
})

test('until the log has been read, the row has no words to show', () => {
  const [, , read] = toThoughtTimeline({ blocks: toThinkingBlocks(live), inputs: [], local: [], logEntries: [] })
  assert.deepEqual(read, {
    authorAgentId: null, authorUserId: null, content: null, key: 'message-3', kind: 'read', messageId: null,
  })
})

test('an agent context row carries its own identity, including when it acts for a person', () => {
  const [, , row] = toThoughtTimeline({
    blocks: toThinkingBlocks(live), inputs: [], local: [],
    logEntries: [{ ...log[0]!, authorAgentId: 'agent-fin', authorUserId: ME }],
  })
  assert.ok(row?.kind === 'read')
  assert.equal(row.authorAgentId, 'agent-fin')
  assert.equal(row.authorUserId, ME)
})

test('a dropped steer retains its durable chat receipt when the dialog has no local send state', () => {
  const [row] = toThoughtTimeline({ blocks: [], local: [], logEntries: [], inputs: [
    input('steer-1', 'dropped', { sentToChatAt: at(9), sentMessageId: 'message-sent' }),
  ] })
  assert.ok(row?.kind === 'steer')
  assert.equal(row.sentToChatAt, at(9))
})

test('unread steers sit at the foot, oldest first, with where they stand', () => {
  const items = toThoughtTimeline({
    blocks: toThinkingBlocks(live),
    inputs: [
      input('steer-5', 'dropped', { dropReason: 'paused' }),
      input('steer-2', 'waiting'),
      input('steer-3', 'taken', { chunkId: '3' }),
      input('steer-4', 'dropped'),
    ],
    local: [],
    logEntries: log,
  })
  const steers = items.flatMap((item) => (item.kind === 'steer' ? [item] : []))
  assert.deepEqual(steers.map((item) => [item.id, item.outcome]), [
    ['steer-2', 'waiting'], ['steer-4', 'finished'], ['steer-5', 'paused'],
  ])
  assert.equal(items.at(-1)?.kind, 'steer', 'after every thought')
  assert.ok(!steers.some((item) => item.id === 'steer-3'), 'a taken steer is its read row, once')
})

test('a steer this dialog sent stands until the server lists it; a refused one offers the chat', () => {
  const local = [
    { content: 'sending', createdAt: at(8), id: 'local-1', refused: false },
    { content: 'too late', createdAt: at(9), id: 'local-2', refused: true },
  ]
  const before = toThoughtTimeline({ blocks: [], inputs: [], local, logEntries: [] })
  assert.deepEqual(before.map((item) => item.kind === 'steer' && [item.id, item.outcome]), [
    ['local-1', 'waiting'], ['local-2', 'not_steerable'],
  ])
  const listed = toThoughtTimeline({ blocks: [], inputs: [input('local-1', 'taken')], local, logEntries: [] })
  assert.deepEqual(listed.map((item) => item.kind === 'steer' && item.id), ['local-2'])
})
