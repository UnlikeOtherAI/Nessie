import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiClientError } from '@nessie/client-core'

import {
  MOVE_CONVERSATION_UPDATES_ACTION_ID, conversationMoveNotice, mayMoveConversationUpdates,
  moveConversationUpdatesHeaderActions, type ConversationMoveDoorway,
} from '../src/components/features/channels/move-conversation-updates'

/** "Move updates to a new conversation": who is offered it, and what each answer says. */

const t = (key: string) => key
const dm = { isGroupDm: false, type: 'dm' }
const bound = { agentId: 'agent', isGeneral: false, source: { kind: 'schedule' as const } }
const doorway = (notice: ConversationMoveDoorway['notice'] = null): ConversationMoveDoorway =>
  ({ notice, onDismiss: () => undefined, onMove: () => undefined, onRetry: () => undefined })

describe('who is offered the move', () => {
  it('is offered in a conversation of a one-person agent DM that something reports into', () => {
    assert.equal(mayMoveConversationUpdates({ channel: dm, conversation: bound, conversationAgentId: 'agent' }), true)
  })

  it('is not offered where nothing reports, in General, in a room, a group DM or with another agent', () => {
    const cases = [
      { channel: dm, conversation: { ...bound, source: null }, conversationAgentId: 'agent' },
      { channel: dm, conversation: { ...bound, isGeneral: true }, conversationAgentId: 'agent' },
      { channel: { type: 'channel' }, conversation: bound, conversationAgentId: 'agent' },
      { channel: { isGroupDm: true, type: 'dm' }, conversation: bound, conversationAgentId: 'agent' },
      { channel: dm, conversation: bound, conversationAgentId: 'other' },
      { channel: dm, conversation: bound, conversationAgentId: null },
      { channel: dm, conversation: null, conversationAgentId: 'agent' },
      { channel: null, conversation: bound, conversationAgentId: 'agent' },
    ]
    for (const input of cases) assert.equal(mayMoveConversationUpdates(input), false, JSON.stringify(input))
  })
})

describe('the header action', () => {
  it('is one low-priority action, held while the move is under way', () => {
    const [action, ...rest] = moveConversationUpdatesHeaderActions(doorway(), t)
    assert.equal(rest.length, 0)
    assert.equal(action?.id, MOVE_CONVERSATION_UPDATES_ACTION_ID)
    assert.equal(action?.label, 'child.move.headerAction')
    assert.equal(action?.disabled, false)
    assert.equal(moveConversationUpdatesHeaderActions(doorway({ kind: 'pending' }), t)[0]?.disabled, true)
    assert.deepEqual(moveConversationUpdatesHeaderActions(null, t), [])
  })
})

describe('what the header says when the move did not happen', () => {
  it('names a known refusal, which a retry would not change', () => {
    for (const [code, status, key] of [
      ['NOTHING_TO_MOVE', 409, 'child.move.nothingToMove'],
      ['SKIP_WHEN_EMPTY', 409, 'child.move.skipWhenEmpty'],
      ['THREAD_NOT_FOUND', 404, 'child.move.notFound'],
    ] as const) {
      assert.deepEqual(conversationMoveNotice(new ApiClientError('x', code, status), t),
        { kind: 'refused', message: key })
    }
  })

  it('treats any other refusal as final, and a server or network failure as worth a retry', () => {
    assert.equal(conversationMoveNotice(new ApiClientError('No', 'DESTINATION_REFUSED', 422), t).kind, 'refused')
    assert.equal(conversationMoveNotice(new ApiClientError('Down', 'INTERNAL', 503), t).kind, 'failed')
    assert.deepEqual(conversationMoveNotice(new TypeError('fetch failed'), t),
      { kind: 'failed', message: 'child.move.failed' })
  })
})
