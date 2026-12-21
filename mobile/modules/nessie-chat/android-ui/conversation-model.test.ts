import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canComposeMessage, mergeTranscript, messageCommands, messageReactions, messageRoot, refreshesNativeTranscript,
  startChatRun, transcriptEntries, transcriptPath } from './conversation-model'

test('native realtime refreshes on reconnect or matching message events without read-event feedback', () => {
  const message = { data: { channelId: 'channel', threadId: 'thread' } }
  for (const event of ['message.new', 'message.reply', 'message.reply.meta']) {
    assert.equal(refreshesNativeTranscript(event, message, 'channel', 'thread'), true)
    assert.equal(refreshesNativeTranscript(event, message, 'channel', 'other'), false)
    assert.equal(refreshesNativeTranscript(event, message, 'other', 'thread'), false)
  }
  assert.equal(refreshesNativeTranscript('realtime.gap', {}, 'channel', 'thread'), true)
  assert.equal(refreshesNativeTranscript('connected', {}, 'channel', 'thread'), true)
  assert.equal(refreshesNativeTranscript('thread.read', message, 'channel', 'thread'), false)
})

test('earlier transcript pages and refreshed messages overlap without duplicates', () => {
  const oldest = { id: 'oldest', createdAt: '2026-11-23T00:00:00.000Z' }
  const middle = { id: 'middle', createdAt: '2026-11-24T00:00:00.000Z' }
  const newest = { id: 'newest', createdAt: '2026-11-25T00:00:00.000Z' }
  assert.deepEqual(mergeTranscript([middle, oldest], [newest, middle], true), [oldest, middle, newest])
  const edited = { ...middle, content: 'New text', editedAt: '2026-11-25T10:00:00.000Z' }
  assert.deepEqual(mergeTranscript([newest, edited], [oldest, middle, newest]), [oldest, edited, newest])
  assert.equal(transcriptPath('thread', 'parent', 'cursor+/='),
    '/api/v1/messaging/threads/thread/messages?rootMessageId=parent&before=cursor%2B%2F%3D')
})

test('unavailable content and read-only channels fence interaction', () => {
  const writable = { viewerCanPost: true, viewerIsMember: true }
  const own = { id: 'reply', rootMessageId: 'parent', userId: 'viewer', role: 'user', content: 'Text' }
  assert.equal(messageCommands(own, writable, 'viewer', 'parent').edit, true)
  assert.equal(messageCommands(own, writable, 'someone-else', 'parent').delete, false)
  const restrictedParent = { ...own, restricted: true }
  const restricted = messageCommands(restrictedParent, writable, 'viewer')
  assert.equal(restricted.copyText, false)
  assert.equal(restricted.markUnread, false)
  assert.equal(canComposeMessage(writable, 'parent', restrictedParent), false)
  assert.equal(canComposeMessage(writable, 'parent', { ...own, requiresConfirmation: true }), false)
  assert.equal(canComposeMessage({ viewerCanPost: false }), false)
  assert.equal(messageRoot(own), 'parent')
})

test('reaction chips count every author and select only the viewer’s own reaction', () => {
  const reactions = [
    { emoji: '👍', userId: 'other' }, { emoji: '❤️', agentId: 'agent', onBehalfOfUserId: 'me' },
    { emoji: '👍', userId: 'me' }, { userId: 'me' },
  ]
  assert.deepEqual(messageReactions({ reactions }, 'me'), [
    { emoji: '👍', count: 2, isMine: true },
    { emoji: '❤️', count: 1, isMine: false },
  ])
})

test('steers follow the live reply and a distinct reply thread keeps its own activity', () => {
  const run = { agentId: 'a', id: 'r', requester: 'me', root: '', text: 'Working', replyStartedAt: '02' }
  const thread = { ...run, id: 'side', root: 'earlier' }
  const runs = startChatRun([thread, { ...run, id: 'old' }], run)
  assert.deepEqual(runs, [thread, run])
  const rows = [{ id: 'ask', createdAt: '01' }, { id: 'steer', createdAt: '03' }]
  const { entries } = transcriptEntries(rows, [run])
  assert.deepEqual(entries.map(item => 'run' in item ? item.run.id : item.row.id), ['ask', 'r', 'steer'])
  const reply = { id: 'final', role: 'assistant', createdAt: '04', metadata: { postedByRunId: 'r', replyStartedAt: '02' } }
  const done = transcriptEntries([...rows, reply], [run])
  assert.equal(done.pending.length, 0)
  assert.deepEqual(done.entries.map(item => item.at), ['01', '02', '03'])
})
