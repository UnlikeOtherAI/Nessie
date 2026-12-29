import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { ApiClientError } from '@nessie/client-core'

import {
  conversationListLayout, conversationListState, conversationPageFailure, conversationPageSource,
  fetchOlderConversations, sameConversationList, splitHalfSlot, splitListState, type ListSource,
} from '../src/facades/agents/conversations/conversation-list-state'
import { agentKeys } from '../src/facades/agents/keys'

/** The agent's Activity page: chats, exchanges and every workspace fold judged together. */

const loaded = (rowCount: number, more = false): ListSource =>
  ({ isPending: false, isError: false, hasNextPage: more, rowCount })

describe('an older page in Activity and agent history', () => {
  it('requests the next page during a refresh and leaves an existing append alone', () => {
    const calls: unknown[][] = []
    const fetchNextPage = (...options: unknown[]) => calls.push(options)
    fetchOlderConversations({ fetchNextPage, isFetchingNextPage: false })
    fetchOlderConversations({ fetchNextPage, isFetchingNextPage: true })
    assert.deepEqual(calls, [[]], 'use the normal cancelling fetch once')
  })

  it('a poll cannot finish an older page that still has the same cursor', () => {
    const poll = { error: null, isFetchNextPageError: false, isSuccess: true }
    const failed = conversationPageFailure(null, 'only', 'older', {
      error: new Error('offline'), isFetchNextPageError: true, isSuccess: false,
    })
    assert.ok(failed)
    assert.equal(conversationPageFailure(failed, 'only', 'older', poll), failed)
    assert.equal(conversationPageFailure(failed, 'only', 'different', poll), null)
    assert.equal(conversationPageFailure(failed, 'only', null, poll), null)
    assert.equal(conversationPageFailure(failed, 'search', 'older', poll), null)
    assert.equal(conversationPageSource({
      ...poll, pageFailure: failed, hasNextPage: true, isPending: false, isError: false, isLoadingError: false,
    }, 1, true).nextFailed, true)
  })

  it('a failed refresh cannot restore rows hidden by a refusal', () => {
    const denied = conversationPageFailure(null, 'only', 'older', {
      error: new ApiClientError('denied', undefined, 403), isFetchNextPageError: true, isSuccess: false,
    })
    const offline = { error: new Error('offline'), isFetchNextPageError: false, isSuccess: false }
    const held = conversationPageFailure(denied, 'only', 'older', offline)
    assert.equal(conversationPageSource({
      ...offline, pageFailure: held, hasNextPage: true, isPending: false, isError: true, isLoadingError: false,
    }, 1, true).isError, true)
    assert.equal(conversationPageFailure(held, 'only', 'older', { ...offline, error: null, isSuccess: true }), null)
  })

  it('keeps chats usable while Ongoing recovers, hiding previous updates after a refusal', () => {
    for (const status of [503, 401, 403, 404]) {
      const ongoing = conversationPageSource({
        error: new ApiClientError('read failed', undefined, status), isError: true, isFetchNextPageError: true,
        hasNextPage: true, isPending: false, isLoadingError: false,
      }, 2, true)
      const layout = conversationListLayout({ ongoing, chats: loaded(1), folds: [], exchanges: null })
      assert.equal(layout.state, 'ready')
      assert.equal(layout.chats, 'rows')
      assert.equal(layout.note, null)
      assert.equal(layout.ongoing, status === 503 ? 'rows' : 'failed')
      assert.equal(ongoing.nextFailed, status === 503)
    }
  })

  for (const split of [false, true]) {
    const layout = (status: number, count: number) => conversationListLayout({
      ongoing: split ? loaded(0) : null, chats: loaded(0), folds: split ? [] : [loaded(0)],
      exchanges: conversationPageSource({
        error: new ApiClientError('read failed', undefined, status), isError: true, isFetchNextPageError: true,
        hasNextPage: true, isPending: false, isLoadingError: false,
      }, count, split),
    })

    it(`keeps the list and offers retry even if the first page had no visible rows (split=${split})`, () => {
      for (const count of [0, 2]) {
        const result = layout(503, count)
        assert.equal(result.state, 'ready')
        assert.equal(result.exchanges, 'rows')
        assert.equal(result.note, 'failed')
      }
    })

    it(`hides earlier exchanges when access is lost (split=${split})`, () => {
      for (const status of [401, 403, 404]) {
        const result = layout(status, 2)
        if (split) assert.equal(result.exchanges, 'failed')
        else assert.equal(result.state, 'error')
      }
    })
  }
})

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
    assert.equal(splitListState([failed, loaded(0)]), 'ready', 'not empty: the failed half\u2019s retry note stands')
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

describe('Classic\u2019s agent DM column: Ongoing, the chats and the exchanges each on their own', () => {
  const failed: ListSource = { ...loaded(0), isError: true }
  const pending: ListSource = { ...loaded(0), isPending: true }
  const layout = (ongoing: ListSource, chats: ListSource, exchanges: ListSource) =>
    conversationListLayout({ ongoing, chats, exchanges, folds: [] })

  it('keeps the chats that loaded while Ongoing loads or failed, and the reverse', () => {
    // Before, one state over both halves: a loading or failed Ongoing hid every chat.
    assert.equal(splitListState([pending, loaded(4), loaded(1)]), 'ready')
    assert.equal(splitHalfSlot(pending), 'loading')
    assert.equal(splitListState([failed, loaded(4), loaded(1)]), 'ready')
    assert.equal(splitHalfSlot(failed), 'failed')
  })

  for (const [name, ongoing] of [['answered', loaded(2)], ['loading', pending], ['failed', failed]] as const) {
    describe(`with Ongoing ${name}`, () => {
      const slot = splitHalfSlot(ongoing)

      it('draws loaded chats while the exchanges failed, with the exchanges\u2019 retry note under them', () => {
        assert.deepEqual(layout(ongoing, loaded(4), failed),
          { state: 'ready', ongoing: slot, chats: 'rows', exchanges: 'failed', note: 'failed' })
      })

      it('draws loaded chats while the exchanges load, with a loading row under them', () => {
        assert.deepEqual(layout(ongoing, loaded(4), pending),
          { state: 'ready', ongoing: slot, chats: 'rows', exchanges: 'loading', note: 'loading' })
      })

      it('is not empty while the exchanges failed, though no chat answered with rows', () => {
        assert.deepEqual(layout(ongoing, loaded(0), failed),
          { state: 'ready', ongoing: slot, chats: 'rows', exchanges: 'failed', note: 'failed' })
      })
    })
  }

  it('is empty only when every read answered empty, and fails as a whole only when every read failed', () => {
    assert.equal(layout(loaded(0), loaded(0), loaded(0)).state, 'empty')
    assert.equal(layout(failed, failed, failed).state, 'error')
    assert.equal(layout(pending, pending, pending).state, 'pending')
    // The exchanges join the list when they answer; the chats' own note stands while they have none.
    assert.deepEqual(layout(loaded(0), pending, loaded(2)),
      { state: 'ready', ongoing: 'rows', chats: 'loading', exchanges: 'rows', note: 'loading' })
  })

  it('leaves a list without Ongoing judged as one, every part\u2019s rows drawn', () => {
    const whole = (chats: ListSource, exchanges: ListSource) =>
      conversationListLayout({ ongoing: null, chats, exchanges, folds: [loaded(0)] })
    assert.deepEqual(whole(loaded(4), failed),
      { state: 'error', ongoing: 'rows', chats: 'rows', exchanges: 'rows', note: null })
    assert.equal(whole(loaded(4), pending).state, 'pending')
    assert.equal(whole(loaded(0), loaded(0)).state, 'empty')
  })

  it('is what the column draws, with a note in place of a part that has no rows to show', () => {
    const list = readFileSync(new URL(
      '../src/components/features/agents/conversations/AgentConversationList.tsx', import.meta.url), 'utf8')
    assert.match(list, /const layout = conversationListLayout\(\{/)
    assert.match(list, /<ConversationHalfNote onRetry=\{retryChats\} slot=\{layout\.note\}/)
    assert.match(list, /slot=\{layout\.ongoing\}/)
    assert.match(list, /layout\.exchanges === 'rows' \? exchangeRows : \[\]/)
  })

  it('names no empty list of chats, and keeps the chats\u2019 note where the rows would be', () => {
    const list = readFileSync(new URL(
      '../src/components/features/agents/conversations/AgentConversationList.tsx', import.meta.url), 'utf8')
    const chats = list.match(new RegExp([
      /\{ordinary\.length > 0 \? \(\s*/,
      /<div aria-label=\{ongoingShown \? t\('list\.chats'\) : undefined\}[^>]*role="list">/,
    ].map((part) => part.source).join('')))
    assert.ok(chats, 'the chats\u2019 list is drawn only when it has rows')
    const note = list.indexOf('<ConversationHalfNote onRetry={retryChats}')
    assert.ok(chats.index! < note, 'the note stays under where the rows are drawn')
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
