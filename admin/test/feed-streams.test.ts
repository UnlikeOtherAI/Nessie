import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFeedItems } from '../src/components/features/channels/channel-feed.js'
import { pendingFeedRuns, withLiveReplies } from '../src/components/features/channels/feed-streams.js'
import type { ThreadMessageRecord } from '../src/lib/api-client.js'

const at = (minute: number) => `2026-12-21T10:0${minute}:00.000Z`
const turn = (id: string, minute: number): ThreadMessageRecord => ({
  id, role: 'user', threadId: 't', rootMessageId: null, agentId: null, content: id, createdAt: at(minute), reactions: [],
})
const run = {
  agentId: 'a', content: 'First part', replyStartedAt: at(2), rootMessageId: null, runId: 'run', thinking: [],
}

test('live text and the completed reply precede both steers without changing server history', () => {
  const rows = [turn('ask', 1), turn('one', 3), turn('two', 4)]
  const live = withLiveReplies(buildFeedItems(rows, 'en'), [run])
  assert.deepEqual(live.map(item => item.kind === 'message' ? item.message.id : item.kind),
    ['date', 'ask', 'stream', 'one', 'two'])
  const reply = { ...turn('reply', 5), role: 'assistant' as const, agentId: 'a', metadata: { postedByRunId: run.runId } }
  assert.deepEqual(pendingFeedRuns(buildFeedItems([...rows, reply], 'en'), [run]), [run])
  const history = [...rows, { ...reply, metadata: { ...reply.metadata, replyStartedAt: run.replyStartedAt } }]
  const final = buildFeedItems(history, 'en')
  assert.deepEqual(pendingFeedRuns(final, [run]), [])
  assert.deepEqual(final.flatMap(item => item.kind === 'message' ? item.message.id : []), ['ask', 'reply', 'one', 'two'])
  assert.equal(history.at(-1)?.id, 'reply')
})
