import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appendThinkingEntry,
  countSettledToolLines,
  countThinkingEntries,
  groupPendingByRoot,
  mergeThinkingEntries,
  reconcileThreadThinking,
  selectPendingForRoot,
  startPendingRun,
  toThinkingBlocks,
  toThinkingLines,
  type PendingStreamMessage,
  type ThinkingEntry,
  type ThreadThinkingRun,
} from '../src/facades/threads/thinking.js'

const reasoning = (id: string, content: string): ThinkingEntry => ({
  content,
  id,
  kind: 'reasoning',
})

const tool = (id: string, content: string): ThinkingEntry => ({
  content,
  id,
  kind: 'tool',
})

const pending = (overrides: Partial<PendingStreamMessage> = {}): PendingStreamMessage => ({
  agentId: 'agent-1',
  content: '',
  rootMessageId: null,
  runId: 'run-1',
  thinking: [],
  ...overrides,
})

const bootstrapRun = (overrides: Partial<ThreadThinkingRun> = {}): ThreadThinkingRun => ({
  agentId: 'agent-1',
  entries: [],
  lastChunkId: null,
  rootMessageId: null,
  runId: 'run-1',
  startedAt: '2026-08-05T10:00:00.000Z',
  ...overrides,
})

test('toThinkingBlocks joins consecutive reasoning flushes into one passage', () => {
  // The recorder flushes on size/time, never on sentence boundaries.
  const blocks = toThinkingBlocks([
    reasoning('1', 'Checking the sche'),
    reasoning('2', 'ma for the reply anchor.'),
    tool('3', 'kb_search: reply anchor'),
    reasoning('4', 'Found it.'),
  ])

  assert.deepEqual(
    blocks.map((block) => [block.kind, block.text]),
    [
      ['reasoning', 'Checking the schema for the reply anchor.'],
      ['tool', 'Using kb search.'],
      ['reasoning', 'Found it.'],
    ],
  )
})

test('toThinkingLines splits reasoning on newlines and keeps tool lines whole', () => {
  const lines = toThinkingLines([
    reasoning('1', 'first line\n\nsecond line\n'),
    tool('2', 'web_search: où est le rapport'),
  ])

  assert.deepEqual(
    lines.map((line) => [line.kind, line.text]),
    [
      ['reasoning', 'first line'],
      ['reasoning', 'second line'],
      ['tool', 'Using web search.'],
    ],
  )
})

test('toThinkingLines keeps only the tail and gives every line a distinct key', () => {
  const lines = toThinkingLines([reasoning('1', 'a\nb\nc\nd\ne'), tool('2', 'run_task: x')], 3)

  assert.deepEqual(
    lines.map((line) => line.text),
    ['d', 'e', 'Using run task.'],
  )
  assert.equal(new Set(lines.map((line) => line.key)).size, 3)
})

test('toThinkingLines survives entries without chunk ids', () => {
  const lines = toThinkingLines([
    { content: 'no id here', kind: 'reasoning' },
    { content: 'tool_call: y', kind: 'tool' },
  ])

  assert.deepEqual(
    lines.map((line) => line.text),
    ['no id here', 'Using tool call.'],
  )
  assert.equal(new Set(lines.map((line) => line.key)).size, 2)
})

test('appendThinkingEntry ignores a chunk that is already present', () => {
  const entries = [reasoning('10', 'first')]
  const appended = appendThinkingEntry(entries, reasoning('11', 'second'))
  assert.equal(appended.length, 2)

  // Same reference back, so a duplicate never triggers a re-render.
  assert.equal(appendThinkingEntry(appended, reasoning('11', 'second')), appended)
})

test('appendThinkingEntry rewrites a tool line that arrives again with new content, where it stands', () => {
  const tool = (id: string, content: string) => ({ content, id, kind: 'tool' as const })
  const entries = [tool('10', 'coding_session_wait: sessionId=a'), reasoning('11', 'thinking')]
  const rewritten = appendThinkingEntry(entries, tool('10', 'coding_session_wait: Claude Code: working — 14 steps'))
  assert.deepEqual(rewritten.map((entry) => entry.content), [
    'coding_session_wait: Claude Code: working — 14 steps',
    'thinking',
  ])
  // The same content again changes nothing, and a reasoning chunk is never rewritten.
  assert.equal(appendThinkingEntry(rewritten, tool('10', 'coding_session_wait: Claude Code: working — 14 steps')), rewritten)
  assert.equal(appendThinkingEntry(rewritten, reasoning('11', 'other')), rewritten)
})

test('mergeThinkingEntries dedupes by chunk id and restores durable order', () => {
  // The live tail arrived first; the fetched history fills in the older prefix.
  const merged = mergeThinkingEntries(
    [reasoning('9', 'ninth'), reasoning('10', 'tenth')],
    [reasoning('8', 'eighth'), reasoning('9', 'ninth'), reasoning('10', 'tenth')],
  )

  assert.deepEqual(
    merged.map((entry) => entry.id),
    ['8', '9', '10'],
  )
})

test('mergeThinkingEntries orders numerically, not lexicographically', () => {
  const merged = mergeThinkingEntries([reasoning('100', 'hundred')], [reasoning('99', 'ninety-nine')])

  assert.deepEqual(
    merged.map((entry) => entry.id),
    ['99', '100'],
  )
})

test('mergeThinkingEntries keeps arrival order when a chunk id is missing', () => {
  const merged = mergeThinkingEntries(
    [{ content: 'live', kind: 'reasoning' }],
    [reasoning('1', 'fetched')],
  )

  assert.deepEqual(
    merged.map((entry) => entry.content),
    ['live', 'fetched'],
  )
})

test('reconcileThreadThinking seeds runs the client never saw start', () => {
  const reconciled = reconcileThreadThinking(
    [],
    [
      bootstrapRun({
        entries: [
          { content: 'mid-run thought', createdAt: '2026-08-05T10:00:01.000Z', id: '5', kind: 'reasoning' },
        ],
        rootMessageId: 'msg-root',
        runId: 'run-late',
      }),
    ],
  )

  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0]?.runId, 'run-late')
  assert.equal(reconciled[0]?.rootMessageId, 'msg-root')
  assert.equal(reconciled[0]?.seededFromBootstrap, true)
  assert.deepEqual(
    reconciled[0]?.thinking.map((entry) => entry.content),
    ['mid-run thought'],
  )
})

test('reconcileThreadThinking merges the bootstrap tail into a known run', () => {
  const reconciled = reconcileThreadThinking(
    [pending({ content: 'partial reply', thinking: [reasoning('5', 'seen live')] })],
    [
      bootstrapRun({
        entries: [
          { content: 'seen live', createdAt: '2026-08-05T10:00:01.000Z', id: '5', kind: 'reasoning' },
          { content: 'missed chunk', createdAt: '2026-08-05T10:00:02.000Z', id: '6', kind: 'tool' },
        ],
      }),
    ],
  )

  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0]?.content, 'partial reply')
  assert.equal(reconciled[0]?.seededFromBootstrap, undefined)
  assert.deepEqual(
    reconciled[0]?.thinking.map((entry) => entry.id),
    ['5', '6'],
  )
})

test('reconcileThreadThinking drops runs the bootstrap no longer reports', () => {
  const reconciled = reconcileThreadThinking([pending({ runId: 'run-zombie' })], [])
  assert.deepEqual(reconciled, [])
})

// The zombie-bubble race: a bootstrap response captured while a run was live
// resolves after that run's `stream.done` removed it locally. The finished-run
// guard must stop the stale response from re-seeding the bubble.
test('reconcileThreadThinking never re-seeds a run whose stream.done was seen', () => {
  const reconciled = reconcileThreadThinking(
    [],
    [
      bootstrapRun({
        entries: [
          { content: 'stale view', createdAt: '2026-08-05T10:00:01.000Z', id: '9', kind: 'reasoning' },
        ],
        runId: 'run-finished',
      }),
      bootstrapRun({ entries: [], runId: 'run-still-live' }),
    ],
    new Set<string>(),
    new Set(['run-finished']),
  )

  assert.deepEqual(
    reconciled.map((entry) => entry.runId),
    ['run-still-live'],
  )
})

test('reconcileThreadThinking keeps a run that started after the request went out', () => {
  const reconciled = reconcileThreadThinking(
    [pending({ runId: 'run-fresh' })],
    [],
    new Set(['run-fresh']),
  )

  assert.deepEqual(
    reconciled.map((entry) => entry.runId),
    ['run-fresh'],
  )
})

test('selectPendingForRoot returns only the runs anchored to that root', () => {
  const entries = [
    pending({ rootMessageId: 'root-a', runId: 'run-a' }),
    pending({ rootMessageId: 'root-b', runId: 'run-b' }),
    pending({ rootMessageId: null, runId: 'run-top' }),
  ]

  assert.deepEqual(
    selectPendingForRoot(entries, 'root-a').map((entry) => entry.runId),
    ['run-a'],
  )
  assert.deepEqual(selectPendingForRoot(entries, null), [])
  assert.deepEqual(selectPendingForRoot(entries, undefined), [])
})

test('groupPendingByRoot indexes thread-anchored runs and skips top-level ones', () => {
  const grouped = groupPendingByRoot([
    pending({ rootMessageId: 'root-a', runId: 'run-a' }),
    pending({ rootMessageId: 'root-a', runId: 'run-a2' }),
    pending({ rootMessageId: null, runId: 'run-top' }),
  ])

  assert.deepEqual(
    grouped.get('root-a')?.map((entry) => entry.runId),
    ['run-a', 'run-a2'],
  )
  assert.equal(grouped.size, 1)
})

test('countThinkingEntries totals the ticker growth across runs', () => {
  assert.equal(
    countThinkingEntries([
      pending({ runId: 'run-a', thinking: [reasoning('1', 'a'), tool('2', 'b')] }),
      pending({ runId: 'run-b', thinking: [reasoning('3', 'c')] }),
    ]),
    3,
  )
})

const screenshot = {
  attachmentId: '40000000-0000-4000-8000-000000000001',
  byteLength: 13_715,
  filename: 'kelpie-screenshot-1.png',
  hasThumbnail: true,
  mimeType: 'image/png',
}

test('a live tool line takes the screenshots only the full log carries, in the live order', () => {
  // The live line was published before its call returned anything; the full
  // log, read once it had, holds the same chunk with its images.
  const live = [reasoning('1', 'Opening the page.'), tool('2', 'executor_mcp_call: server=kelpie')]
  const log = [
    reasoning('1', 'Opening the page.'),
    { ...tool('2', 'executor_mcp_call: server=kelpie'), attachments: [screenshot] },
    reasoning('3', 'The page loaded.'),
  ]

  const merged = mergeThinkingEntries(live, log)
  assert.deepEqual(merged.map((entry) => entry.id), ['1', '2', '3'])
  assert.deepEqual(merged[1]?.attachments, [screenshot])
  assert.equal(live[1]?.attachments, undefined, 'the live view itself is not mutated')

  const blocks = toThinkingBlocks(merged)
  assert.deepEqual(blocks.map((block) => [block.kind, block.attachments?.length ?? 0]), [
    ['reasoning', 0],
    ['tool', 1],
    ['reasoning', 0],
  ])
})

test('a tool line counts as returned once something follows it, or once the run stops streaming', () => {
  const running = toThinkingBlocks([reasoning('1', 'Look.'), tool('2', 'kelpie_navigate'), tool('3', 'kelpie_screenshot')])
  assert.equal(countSettledToolLines(running, true), 1, 'the newest line may still be running')
  assert.equal(countSettledToolLines(running, false), 2, 'a finished run has returned every call')

  const answered = toThinkingBlocks([tool('2', 'kelpie_screenshot'), reasoning('3', 'It shows a login form.')])
  assert.equal(countSettledToolLines(answered, true), 1)
  assert.equal(countSettledToolLines([], true), 0)
})

test('platform status replaces stale live reasoning while the full log preserves it', () => {
  const entries: ThinkingEntry[] = [
    reasoning('1', 'I will choose a joke.'),
    { id: '2', kind: 'status', content: 'checking_completion' },
  ]
  assert.deepEqual(toThinkingLines(entries).map((line) => line.text), ['checking_completion'])
  assert.deepEqual(toThinkingBlocks(entries).map((line) => line.text), [
    'I will choose a joke.', 'checking_completion',
  ])
  entries.push(reasoning('3', 'I need to update the requested log.'))
  assert.deepEqual(toThinkingLines(entries).map((line) => line.text), ['I need to update the requested log.'])
  const restored = reconcileThreadThinking([], [{
    agentId: 'agent', rootMessageId: null, runId: 'run', startedAt: null, lastChunkId: '2',
    entries: entries.slice(0, 2).map((entry) => ({ ...entry, id: entry.id!, createdAt: '2026-09-27T00:00:00Z' })),
  }])
  assert.deepEqual(toThinkingLines(restored[0]!.thinking).map((line) => line.text), ['checking_completion'])
})

test('a replacement start retires a stale bubble only for the same requester and exchange', () => {
  const active = pending({ steeringRequesterUserId: 'me' })
  const next = { ...active, runId: 'next' }
  const independent = [
    { ...active, runId: 'older', rootMessageId: 'early' },
    { ...active, runId: 'another', agentId: 'agent-2' },
    { ...active, runId: 'other', steeringRequesterUserId: 'someone-else' },
    { ...active, runId: 'automatic', steeringRequesterUserId: null },
  ]
  assert.deepEqual(startPendingRun([active, ...independent], next), [...independent, next])
  const stale = bootstrapRun({ steeringRequesterUserId: 'me' })
  assert.deepEqual(reconcileThreadThinking([next], [stale], new Set(['next'])), [next])
  assert.deepEqual(reconcileThreadThinking([], [stale, { ...stale, runId: 'next' }]).map(r => r.runId), ['next'])
})
