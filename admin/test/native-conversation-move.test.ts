import assert from 'node:assert/strict'
import test from 'node:test'
import {
  conversationMoveRouteState, readConversationMoveKept, withoutConversationMoveKept, type ConversationMoved,
} from '../src/components/features/channels/move-conversation-updates'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'
import { resolveBack } from '../src/navigation/back'
import { createPhoneHistoryLedger, recordPhoneHistory } from '../src/navigation/phone-navigation-ledger'

const channelId = '46b2934f-1352-4474-9c10-4342d986b151'
const threadId = 'bab302ca-50cd-44a5-b135-0214a10d167e'
const next = '063d4b0c-2598-42ce-b9aa-01f4b1ce0221'
const source = '/channels/' + channelId + '/threads/' + threadId + '?tab=triggers'
const pathname = '/channels/' + channelId + '/threads/' + next
const moved: ConversationMoved = { channelId, threadId, result: {
  channelId, threadId: next, repeated: false, keptBehind: [{
    id: '00000000-0000-4000-8000-000000000004', kind: 'schedule', name: null, reason: 'skip_when_empty', threadId,
  }],
} }
const native = (state: unknown, action: string) => canPresentNativeChatLocation(
  pathname, { pathname, search: '', hash: '', state }, action, null,
  { platform: 'ios', channelPanels: 1, conversationSections: 1 },
)

test('a hosted partial move carries the reason once and keeps its presenter and Back after dismissal', () => {
  const state = conversationMoveRouteState(moved, 'from')
  assert.deepEqual(conversationMoveRouteState({ ...moved, result: { ...moved.result, repeated: true } }, 'from'), state)
  const kept = readConversationMoveKept(state, next)
  assert.equal(kept?.fromThreadId, threadId)
  assert.deepEqual(kept?.items, moved.result.keptBehind)
  assert.equal(native(state, 'PUSH'), false)
  const arrived = recordPhoneHistory(createPhoneHistoryLedger('from', source), 'PUSH', 'to', pathname)
  const dismissed = withoutConversationMoveKept(state)
  assert.deepEqual(dismissed, { interfaceChatOriginKey: 'from', interfaceChatPresenter: 'web' })
  assert.equal(native(dismissed, 'REPLACE'), false)
  assert.equal(native(dismissed, 'POP'), false)
  assert.equal(readConversationMoveKept(dismissed, next), null)
  const ledger = recordPhoneHistory(arrived, 'REPLACE', 'dismissed', pathname)
  const back = resolveBack({ pathname, ledger, state: dismissed, owners: null })
  assert.ok(back?.kind === 'route' && back.mode === 'pop')
  assert.equal(ledger.entries[ledger.index - 1]?.path, source)
})

test('a complete move, even after a retry, needs no web notice and still returns to the source', () => {
  for (const repeated of [true, false]) {
    const result = { ...moved.result, repeated, keptBehind: [] }
    const state = conversationMoveRouteState({ ...moved, result }, 'from')
    assert.deepEqual(state, { interfaceChatOriginKey: 'from' })
    assert.equal(readConversationMoveKept(state, next), null)
    assert.equal(native(state, 'PUSH'), true)
    assert.equal(conversationMoveRouteState({ ...moved, result }), undefined, 'ordinary web navigation is unchanged')
  }
})
