import assert from 'node:assert/strict'
import test from 'node:test'

import type { TFunction } from 'i18next'

import { thinkingLineLabel } from '../src/components/features/channels/thinking-line-label.js'
import {
  reconcileThreadThinking,
  toThinkingBlocks,
  toThinkingLines,
  type PendingStreamMessage,
  type ThinkingEntry,
} from '../src/facades/threads/thinking.js'

// A `message` chunk is a message the run read mid-run: a person's own words.
// Outside the thought-process dialog it is only ever the fixed line "Reading
// new messages…" — the bubble's ticker, the compact marker under a root row and
// the thread panel all paint `toThinkingLines` through `thinkingLineLabel`.

const SAID = 'Skip step four, the Makita receipt is personal.'
const MESSAGE_ID = '00000000-0000-4000-8000-000000000011'
const REQUESTER = '00000000-0000-4000-8000-000000000012'

// The translation function as the surfaces hold it, answering with the key so
// the test reads which string each line asks for.
const t = ((key: string) => key) as unknown as TFunction<'channels'>

const reasoning = (id: string, content: string): ThinkingEntry => ({ content, id, kind: 'reasoning' })
const message = (id: string): ThinkingEntry => ({ content: SAID, id, kind: 'message', messageId: MESSAGE_ID })

test('a message entry\'s content never reaches the ticker, and reads as the fixed line', () => {
  const entries = [reasoning('1', 'Going through the receipts.'), message('2')]

  const lines = toThinkingLines(entries)
  assert.deepEqual(lines.map((line) => line.kind), ['message'], 'it is a boundary, like a status')
  assert.deepEqual(lines.map((line) => thinkingLineLabel(line, t)), ['thinking.readingMessages'])
  assert.ok(!JSON.stringify(lines).includes(SAID), 'no ticker line carries the words')
  assert.ok(!JSON.stringify(toThinkingBlocks(entries)).includes(SAID), 'nor does any block a surface paints')
})

test('a thought after the message replaces it on the ticker; the log keeps it in place', () => {
  const entries = [reasoning('1', 'Going through the receipts.'), message('2'), reasoning('3', 'Leaving step four out.')]

  assert.deepEqual(toThinkingLines(entries).map((line) => line.text), ['Leaving step four out.'])
  assert.deepEqual(toThinkingBlocks(entries).map((block) => [block.kind, thinkingLineLabel(block, t)]), [
    ['reasoning', 'Going through the receipts.'],
    ['message', 'thinking.readingMessages'],
    ['reasoning', 'Leaving step four out.'],
  ])
})

test('a live message entry, which carries no text, is a boundary too', () => {
  // `stream.thinking.message` carries the chunk id and pointer, never the words.
  const live: ThinkingEntry = { content: '', id: '2', kind: 'message', messageId: null }
  const lines = toThinkingLines([reasoning('1', 'Going through the receipts.'), live])
  assert.deepEqual(lines.map((line) => thinkingLineLabel(line, t)), ['thinking.readingMessages'])
})

test('the bootstrap carries a message entry\'s pointer and the run\'s stored requester', () => {
  const [seeded] = reconcileThreadThinking([], [{
    agentId: 'agent-1',
    entries: [{
      content: SAID, createdAt: '2026-10-12T10:00:00.000Z', id: '2', kind: 'message', messageId: MESSAGE_ID,
    }],
    lastChunkId: '2',
    rootMessageId: null,
    runId: 'run-1',
    startedAt: null,
    steeringRequesterUserId: REQUESTER,
  }])
  assert.equal(seeded?.steeringRequesterUserId, REQUESTER)
  assert.equal(seeded?.thinking[0]?.messageId, MESSAGE_ID)
  assert.ok(!JSON.stringify(toThinkingLines(seeded?.thinking ?? [])).includes(SAID))
})

test('the bootstrap\'s stored requester stands over what stream.start said, unless it says nothing', () => {
  const started: PendingStreamMessage = {
    agentId: 'agent-1', content: '', rootMessageId: null, runId: 'run-1', steeringRequesterUserId: REQUESTER, thinking: [],
  }
  const run = { agentId: 'agent-1', entries: [], lastChunkId: null, rootMessageId: null, runId: 'run-1', startedAt: null }

  const [stored] = reconcileThreadThinking([started], [{ ...run, steeringRequesterUserId: null }])
  assert.equal(stored?.steeringRequesterUserId, null, 'the stored column is the answer')
  const [older] = reconcileThreadThinking([started], [run])
  assert.equal(older?.steeringRequesterUserId, REQUESTER, 'a server that predates the field leaves stream.start\'s')
})
