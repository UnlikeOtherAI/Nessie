import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { conversationListState, sameConversationList, type ListSource }
  from '../src/facades/agents/conversations/conversation-list-state'
import { agentKeys } from '../src/facades/agents/keys'

/** The agent's Activity page: chats, exchanges and every workspace fold judged together. */

const loaded = (rowCount: number, more = false): ListSource =>
  ({ isPending: false, isError: false, hasNextPage: more, rowCount })

describe('the Activity page state over chats, tickets, documents and events', () => {
  it('is not empty while only a fold holds rows', () => {
    // No chats, no exchanges, but event subjects: the page lists them.
    assert.equal(conversationListState([loaded(0), loaded(0), loaded(0), loaded(0), loaded(3)]), 'ready')
  })

  it('is empty, or matches nothing, only when every source is empty with nothing to page', () => {
    assert.equal(conversationListState([loaded(0), loaded(0), loaded(0)]), 'empty')
    assert.equal(conversationListState([loaded(0), loaded(0, true)]), 'ready', 'a fold with more to page')
  })

  it('stays loading while any fold loads, and fails when any fold fails', () => {
    assert.equal(conversationListState([loaded(4), { ...loaded(0), isPending: true }]), 'pending')
    assert.equal(conversationListState([loaded(4), { ...loaded(0), isError: true }]), 'error')
  })
})

describe('the previous list a loading list may show', () => {
  it('keeps a room list across page size and search, never across rooms', () => {
    const room = agentKeys.roomConversations('agent', 'room-a', 20, '')
    assert.equal(sameConversationList(agentKeys.roomConversations('agent', 'room-a', 40, 'plan'), room), true)
    assert.equal(sameConversationList(agentKeys.roomConversations('agent', 'room-b', 20, ''), room), false)
    assert.equal(sameConversationList(agentKeys.roomConversations('other', 'room-a', 20, ''), room), false)
  })

  it('compares a browse list by the workspace kind it folds, not by its page size', () => {
    const tickets = agentKeys.browsedConversations('agent', 20, '', 'ticket')
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 20, 'x', 'ticket'), tickets), true)
    // [4] is the page size on a browse key: equal page sizes must not keep another fold's rows.
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 20, '', 'document'), tickets), false)
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 20, '', ''), tickets), false)
    assert.equal(sameConversationList(agentKeys.roomConversations('agent', 'room-a', 20, ''), tickets), false)
    assert.equal(sameConversationList(undefined, tickets), false)
  })
})
