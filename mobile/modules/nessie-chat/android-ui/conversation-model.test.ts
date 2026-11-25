import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canComposeMessage, mergeTranscript, messageCommands, messageRoot, transcriptPath } from './conversation-model'

test('earlier transcript pages and refreshed messages overlap without duplicates', () => {
  const oldest = { id: 'oldest', createdAt: '2026-11-23T00:00:00.000Z' }
  const middle = { id: 'middle', createdAt: '2026-11-24T00:00:00.000Z' }
  const newest = { id: 'newest', createdAt: '2026-11-25T00:00:00.000Z' }
  assert.deepEqual(mergeTranscript([middle, oldest], [newest, middle], true), [oldest, middle, newest])
  const edited = { ...middle, content: 'New text', editedAt: '2026-11-25T10:00:00.000Z' }
  assert.deepEqual(mergeTranscript([newest, edited], [oldest, middle, newest]), [oldest, edited, newest])
  assert.equal(transcriptPath('thread', 'parent', 'cursor+/='),
    '/api/threads/thread/messages?rootMessageId=parent&before=cursor%2B%2F%3D')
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
