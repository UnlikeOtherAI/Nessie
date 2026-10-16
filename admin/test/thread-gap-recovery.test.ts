import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createThreadGapRecovery } from '../src/facades/threads/thread-gap-recovery.js'
import { threadKeys } from '../src/facades/threads/keys.js'

test('a name-only thread gap refreshes its existing owners once and preserves sibling caches', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  let messages = 0
  let replies = 0
  let thinking = 0
  let documents = 0
  let current = true
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const messageObserver = new QueryObserver(client, { queryKey: threadKeys.messages('one'),
    queryFn: async () => { messages += 1; return ['current'] } })
  const replyObserver = new QueryObserver(client, { queryKey: threadKeys.repliesOf('one', 'root'),
    queryFn: async () => { replies += 1; return ['reply'] } })
  const stopMessages = messageObserver.subscribe(() => undefined)
  const stopReplies = replyObserver.subscribe(() => undefined)
  try {
    await Promise.all([messageObserver.refetch(), replyObserver.refetch()])
    client.setQueryData(threadKeys.messages('sibling'), ['unchanged'])
    const handle = createThreadGapRecovery({ queryClient: client, threadId: 'one', isCurrent: () => current,
      refreshDocuments: () => { documents += 1 }, refreshThinking: async () => { thinking += 1; await held } })
    assert.equal(handle({ event: 'message.new' }), false)
    assert.equal(handle({ event: 'realtime.gap' }), true)
    handle({ event: 'realtime.gap', data: '{"reason":"replay_unavailable"}' })
    assert.equal(thinking, 1)
    assert.equal(documents, 1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(messages, 2)
    assert.equal(replies, 2)
    assert.deepEqual(client.getQueryData(threadKeys.messages('sibling')), ['unchanged'])
    assert.equal(client.getQueryState(threadKeys.messages('sibling'))?.isInvalidated, false)
    current = false
    release()
    await held
    handle({ event: 'realtime.gap' })
    assert.equal(thinking, 1, 'a retired stream cannot start another recovery')
  } finally { release(); stopMessages(); stopReplies(); client.clear() }
})
