import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  conversationListState, joinedSource, sameConversationList, splitHalfSlot, splitListState, type ListSource,
}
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

describe('an agent DM drawn in two halves, Ongoing and the chats', () => {
  const failed: ListSource = { ...loaded(0), isError: true }

  it('draws the half that answered when the other failed', () => {
    assert.equal(splitListState([loaded(3), failed]), 'ready')
    assert.equal(splitListState([failed, loaded(2)]), 'ready')
    assert.equal(splitListState([failed, loaded(0)]), 'empty', 'the caller keeps the failed half\u2019s retry note')
  })

  it('fails only when both halves failed, and loads as a whole only while neither has answered', () => {
    const pending: ListSource = { ...loaded(0), isPending: true }
    assert.equal(splitListState([failed, failed]), 'error')
    assert.equal(splitListState([pending, pending]), 'pending')
    assert.equal(splitListState([loaded(0), loaded(0)]), 'empty')
  })

  it('draws the half that answered while the other still loads, and calls nothing empty meanwhile', () => {
    const pending: ListSource = { ...loaded(0), isPending: true }
    assert.equal(splitListState([loaded(3), pending]), 'ready')
    assert.equal(splitListState([pending, loaded(2)]), 'ready')
    assert.equal(splitListState([loaded(0), pending]), 'ready', 'the loading half may yet bring rows')
    assert.equal(splitListState([pending, failed]), 'ready', 'the failed half\u2019s note beside the loading row')
  })
})

describe('Classic\u2019s agent DM column, drawn in the same two halves', () => {
  const failed: ListSource = { ...loaded(0), isError: true }
  const pending: ListSource = { ...loaded(0), isPending: true }

  it('keeps the chats that loaded while Ongoing loads or failed, and the reverse', () => {
    // Before, one state over both halves: a loading or failed Ongoing hid every chat.
    const chats = joinedSource([loaded(4), loaded(1)])
    assert.equal(splitListState([pending, chats]), 'ready')
    assert.equal(splitHalfSlot(pending), 'loading')
    assert.equal(splitHalfSlot(chats), 'rows')
    assert.equal(splitListState([failed, chats]), 'ready')
    assert.equal(splitHalfSlot(failed), 'failed')
    assert.equal(splitListState([loaded(2), joinedSource([failed, loaded(0)])]), 'ready')
    assert.equal(splitHalfSlot(joinedSource([failed, loaded(0)])), 'failed')
  })

  it('reads the chats and the exchanges as one half', () => {
    assert.deepEqual(joinedSource([loaded(3), loaded(2, true)]),
      { isPending: false, isError: false, hasNextPage: true, rowCount: 5 })
    assert.equal(joinedSource([loaded(3), pending]).isPending, true)
    assert.equal(joinedSource([loaded(3), failed]).isError, true)
  })

  it('is what the column draws, with a note in place of a half that has no rows to show', () => {
    const list = readFileSync(new URL(
      '../src/components/features/agents/conversations/AgentConversationList.tsx', import.meta.url), 'utf8')
    assert.match(list, /ongoingHalf \? splitListState\(\[ongoingHalf, chats\]\)/)
    assert.match(list, /<ConversationHalfNote onRetry=\{retryChats\} slot=\{chatsSlot\}/)
    assert.match(list, /slot=\{ongoingSlot\}/)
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

  it('never shows Ongoing rows in place of the chats, or the reverse', () => {
    // An agent DM reads its chats (`bound: 'exclude'`) and Ongoing (`bound: 'only'`) side by side.
    const chats = agentKeys.roomConversations('agent', 'room-a', 30, '', 'exclude')
    assert.equal(sameConversationList(agentKeys.roomConversations('agent', 'room-a', 30, '', 'only'), chats), false)
    assert.equal(sameConversationList(agentKeys.roomConversations('agent', 'room-a', 60, 'x', 'exclude'), chats), true)
    const browsed = agentKeys.browsedConversations('agent', 30, '', '', 'exclude')
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 15, '', '', 'only'), browsed), false)
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 60, 'x', '', 'exclude'), browsed), true)
  })

  it('never keeps one project\'s ticket conversations for another project', () => {
    const first = agentKeys.browsedConversations('agent', 30, '', 'ticket', '', 'project-a')
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 30, '', 'ticket', '', 'project-b'), first),
      false)
    assert.equal(sameConversationList(agentKeys.browsedConversations('agent', 60, 'x', 'ticket', '', 'project-a'), first),
      true)
  })
})
