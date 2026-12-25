import assert from 'node:assert/strict'
import test from 'node:test'
import { canPresentNativeChatLocation, isNativeInboxPath } from '../src/layouts/admin-shell/native-chat-location'

const channel = '46b2934f-1352-4474-9c10-4342d986b151'
const thread = 'bab302ca-50cd-44a5-b135-0214a10d167e'
const message = '063d4b0c-2598-42ce-b9aa-01f4b1ce0221'
const location = { pathname: `/channels/${channel}/threads/${thread}`, search: '', hash: '' }
const native = (changes: Partial<typeof location> & { state?: unknown } = {},
  action = 'PUSH', previousWebPath: string | null = null) =>
  canPresentNativeChatLocation(
    changes.pathname ?? location.pathname, { ...location, ...changes }, action, previousWebPath,
  )

test('the native chat preview admits compose, alerts, info, research, tab and message jump intents', () => {
  assert.equal(native(), true)
  assert.equal(native({ pathname: '/channels/new' }), true)
  assert.equal(native({ pathname: '/alerts' }), true)
  assert.equal(native({ pathname: '/alerts', search: '?unread=true&page=1' }), true)
  assert.equal(native({ search: `?message=${message}` }), true)
  assert.equal(native({ search: `?messageId=${message}` }), true)
  assert.equal(native({ pathname: '/unread-messages', search: `?channelId=${channel}` }), true)
  assert.equal(native({ search: '?tab=conversations' }), true)
  assert.equal(native({ search: `?research=${thread}` }), true)
  assert.equal(native({ search: `?repositorySetup=${message}` }), true)
  assert.equal(native({ search: '?repositorySetup=agent' }), false)
  assert.equal(native({ pathname: `/channels/${channel}/threads/${thread}/replies/${message}`, search: `?repositorySetup=${message}` }), false)
  assert.equal(native({ pathname: `/channels/${channel}/info`, search: '?section=webhooks' }), true)
  assert.equal(native({ state: { highlightMessageId: message } }), true)
  assert.equal(native({ state: { focusComposer: true } }), true)
  assert.equal(native({ hash: '#message' }), false)
  assert.equal(native({ search: '?incomingCall=1' }), false)
  assert.equal(native({ search: '?tab=files', pathname: `/channels/${channel}/threads/${thread}/replies/${message}` }), false)
  assert.equal(native({ search: '?message=invalid-id' }), false)
  assert.equal(native({ state: { highlightMessageId: 'not-a-uuid' } }), false)
  assert.equal(native({ state: { highlightCallId: 'call' } }), false)
  assert.equal(native({ state: { interfaceChatPresenter: 'web' } }), false)
  assert.equal(native({ pathname: '/channels/inbox' }), true)
  assert.equal(native({ pathname: '/channels/inbox/direct' }), true)
  assert.equal(native({ pathname: '/channels/inbox/unread', search: '?section=direct' }), true)
  assert.equal(native({ pathname: '/channels/inbox/unread', search: `?channelId=${channel}` }), false)
})

test('consuming a one-shot intent keeps its web screen until the next person-requested navigation', () => {
  assert.equal(native({}, 'REPLACE', location.pathname), false)
  assert.equal(native({}, 'REPLACE', '/threads'), true)
  assert.equal(native({}, 'PUSH', location.pathname), true)
  assert.equal(native({}, 'POP', location.pathname), true)
})

test('canonical mail passes supported intents and retains explicit web handoffs', () => {
  const account = `/channels/inbox/mail/gmail/${channel}`
  const compose = account + '/compose'
  for (const [pathname, search] of [[account, '?folder=Studio%20reviews&filter=unread'],
    [account + '/threads/provider%2Fthread', '?folder=INBOX'], [compose, '?mode=reply&threadId=t-1'],
    ['/channels/inbox/mail/compose', `?draftId=${message}`]]) {
    assert.equal(isNativeInboxPath(pathname), true)
    assert.equal(native({ pathname, search }), true)
  }
  assert.equal(isNativeInboxPath('/channels/inbox/mail/gmail/gmail-1'), false)
  assert.equal(native({ pathname: compose, search: `?agentCard=${message}` }), false)
  assert.equal(native({ pathname: compose, search: '?unsupported=1' }), false)
  assert.equal(native({ pathname: account, hash: '#message' }), false)
  assert.equal(native({ pathname: account, state: { interfaceChatPresenter: 'web' } }), false)
  assert.equal(native({ pathname: compose }, 'REPLACE', compose), false)
})
