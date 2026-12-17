import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { conversationListState, type ListSource } from '../src/facades/agents/conversations/conversation-list-state'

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
