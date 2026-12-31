import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { createVisitMemory } from '../src/navigation/visit-memory'
import {
  conversationFileMessagePath,
  conversationFilesPath,
  conversationParentPath,
  getConversationRoute,
  isConversationDetailsRoute,
} from '../src/lib/conversation-navigation'

test('maps a conversation’s Details routes to explicit mobile Back destinations', () => {
  // `/info` and `/info/members` are one screen — Details at General and at
  // Members — so both return to the conversation; adding people is the one
  // screen deeper, over Members.
  const cases = [
    ['/channels/channel_a', 'conversation', '/channels'],
    ['/channels/channel_a/info', 'info', '/channels/channel_a'],
    ['/channels/channel_a/info/members', 'members', '/channels/channel_a'],
    ['/channels/channel_a/info/members/add', 'add-members', '/channels/channel_a/info/members'],
  ] as const

  for (const [pathname, step, parent] of cases) {
    const route = getConversationRoute(pathname)
    assert.ok(route)
    assert.deepEqual(route, { channelId: 'channel_a', step })
    assert.equal(conversationParentPath(route), parent)
    assert.equal(isConversationDetailsRoute(route), step !== 'conversation')
  }
})

test('treats reply-thread URLs as a conversation route', () => {
  assert.deepEqual(
    getConversationRoute('/channels/channel_a/threads/thread_a/replies/message_a'),
    { channelId: 'channel_a', threadId: 'thread_a', step: 'conversation' },
  )
})

test('does not treat Channels roots or other sections as conversation routes', () => {
  assert.equal(getConversationRoute('/channels'), null)
  assert.equal(getConversationRoute('/projects/project_a'), null)
})

test('thread Details cold Back retains the exact conversation and Members parent', () => {
  for (const [suffix, step, parent] of [
    ['info', 'info', '/channels/c1/threads/t1'],
    ['info/members', 'members', '/channels/c1/threads/t1'],
    ['info/members/add', 'add-members', '/channels/c1/threads/t1/info/members'],
  ] as const) {
    const route = getConversationRoute(`/channels/c1/threads/t1/${suffix}`)
    assert.deepEqual(route, { channelId: 'c1', threadId: 't1', step })
    assert.equal(conversationParentPath(route!), parent)
    assert.equal(isConversationDetailsRoute(route), true)
  }
})

test('Files keeps its named conversation and page, dropping unrelated details and one-shot parameters', () => {
  assert.equal(conversationFilesPath('room'), '/channels/room?tab=files')
  assert.equal(conversationFilesPath('c', 't', '?files-page=2&section=agents&message=x&tab=files'),
    '/channels/c/threads/t?tab=files&files-page=2')
})

test('an attachment leads to its own thread and only a reply opens the root panel', () => {
  const file = { threadId: 'other', messageId: 'm' }
  assert.equal(conversationFileMessagePath('c', file), '/channels/c/threads/other?message=m')
  assert.equal(conversationFileMessagePath('c', { ...file, source: { rootMessageId: 'root' } }),
    '/channels/c/threads/other/replies/root?message=m')
})

test('return to a result in the same visit only, never after changing teams or sessions', () => {
  const identity = { apiOrigin: 'https://app.example', organizationId: 'org', teamId: 'a', userId: 'self' }
  const visits = createVisitMemory<{ threadId: string; documents: boolean }>()
  const selection = { threadId: 'review', documents: true }
  try {
    activateTeamContent(identity)
    visits.remember('activity', selection)
    assert.equal(visits.get('elsewhere'), undefined)
    assert.equal(visits.get('activity'), selection)
    activateTeamContent({ ...identity, teamId: 'b' })
    assert.equal(visits.get('activity'), undefined)
    activateTeamContent(identity)
    assert.equal(visits.get('activity'), undefined)
    visits.remember('activity', selection)
    retireTeamContent()
    activateTeamContent(identity)
    assert.equal(visits.get('activity'), undefined)
  } finally {
    retireTeamContent()
  }
})

test('result memory expires the oldest entry and forgets a closed search', () => {
  const searches = createVisitMemory<number>()
  for (let i = 0; i < 20; i += 1) searches.remember(String(i), i)
  searches.remember('0', 40)
  searches.remember('20', 20)
  assert.equal(searches.get('1'), undefined)
  assert.equal(searches.get('0'), 40)
  searches.forget('0')
  assert.equal(searches.get('0'), undefined)
})
