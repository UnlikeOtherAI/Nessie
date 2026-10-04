import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_CONVERSATIONS_COLUMN_WIDTH } from '../src/components/features/agents/conversations/AgentConversationBrowser'
import { dmConversationsPageSize } from '../src/components/features/agents/conversations/dm-conversations-page'
import { SIDEBAR_TREE_PAGE_SIZE } from '../src/components/features/agents/conversations/sidebar-tree-window'
import {
  CHANNEL_TABS,
  conversationListStyle,
  isConversationsColumnShown,
  isConversationsTabAvailable,
} from '../src/components/features/channels/channel-tabs'
import { agentKeys } from '../src/facades/agents/keys'
import { agentConversationsInfiniteQueryOptions } from '../src/facades/agents/queries'
import type { ApiClient } from '../src/lib/api-client'
import {
  CONVERSATION_MIN_WIDTH_BESIDE_COLUMN,
  decideConversationsColumnFit,
} from '../src/components/features/channels/workspace/useConversationsColumnFit'

/**
 * An agent DM's own list of conversations: a column where the page has room
 * for one beside the conversation, the DM's first tab where it has not.
 */

const threshold = AGENT_CONVERSATIONS_COLUMN_WIDTH + CONVERSATION_MIN_WIDTH_BESIDE_COLUMN

test('the column stands only where the conversation keeps a readable width beside it', () => {
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'split', width: threshold }), true)
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'split', width: threshold - 1 }), false)
  // A desktop window, and an upright tablet with the sidebar beside it.
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'split', width: 1000 }), true)
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'split', width: 500 }), false)
})

test('a phone never gets the column, however wide it turns', () => {
  // Landscape on a large phone is wider than the threshold; the layout is
  // decided by form factor precisely so that rotating cannot add a column.
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'single', width: 932 }), false)
  assert.equal(decideConversationsColumnFit({ current: true, layout: 'single', width: null }), false)
})

test('a reading that is not a width keeps the answer it had', () => {
  assert.equal(decideConversationsColumnFit({ current: null, layout: 'split', width: null }), null)
  assert.equal(decideConversationsColumnFit({ current: true, layout: 'split', width: 0 }), true)
  assert.equal(decideConversationsColumnFit({ current: false, layout: 'split', width: 0 }), false)
})

test('the tab is the DM’s first section wherever the column does not fit', () => {
  assert.equal(CHANNEL_TABS[0], 'conversations')
  const dm = { agentDm: true, hasConversations: true, navigationStyle: 'classic' } as const
  assert.equal(isConversationsTabAvailable({ ...dm, columnFits: false }), true)
  assert.equal(isConversationsTabAvailable({ ...dm, columnFits: true }), false)
  // Unmeasured is not "no room": a ?tab=conversations link must survive it.
  assert.equal(isConversationsTabAvailable({ ...dm, columnFits: null }), false)
  // Only an agent DM has one.
  assert.equal(isConversationsTabAvailable({ ...dm, agentDm: false, columnFits: false }), false)
})

test('a DM nobody has talked in has no list to show, as a tab or a column', () => {
  const narrow = { agentDm: true, columnFits: false, navigationStyle: 'classic' } as const
  assert.equal(isConversationsTabAvailable({ ...narrow, hasConversations: false }), false)
  // Not known yet is not "none": the tab waits for the answer.
  assert.equal(isConversationsTabAvailable({ ...narrow, hasConversations: null }), false)
  const wide = { ...narrow, columnFits: true } as const
  assert.equal(isConversationsColumnShown({ ...wide, hasConversations: false }), false)
  assert.equal(isConversationsColumnShown({ ...wide, hasConversations: null }), false)
})

test('Classic draws the DM’s list in the page: a column where it fits, the tab where it does not', () => {
  const dm = { agentDm: true, hasConversations: true, navigationStyle: 'classic' } as const
  assert.equal(isConversationsColumnShown({ ...dm, columnFits: true }), true)
  assert.equal(isConversationsTabAvailable({ ...dm, columnFits: true }), false)
  assert.equal(isConversationsColumnShown({ ...dm, columnFits: false }), false)
  assert.equal(isConversationsTabAvailable({ ...dm, columnFits: false }), true)
  // Only an agent DM has either.
  assert.equal(isConversationsColumnShown({ ...dm, agentDm: false, columnFits: true }), false)
})

test('Tree draws neither: the Channels menu lists the conversations, at any width', () => {
  const dm = { agentDm: true, hasConversations: true, navigationStyle: 'tree' } as const
  for (const columnFits of [true, false, null]) {
    assert.equal(isConversationsColumnShown({ ...dm, columnFits }), false, `column, fits ${String(columnFits)}`)
    assert.equal(isConversationsTabAvailable({ ...dm, columnFits }), false, `tab, fits ${String(columnFits)}`)
  }
})

test('a group DM keeps its list in the page in either style: its menu row has no tree', () => {
  for (const navigationStyle of ['classic', 'tree'] as const) {
    assert.equal(conversationListStyle({ groupDm: true, navigationStyle }), 'classic', navigationStyle)
  }
  assert.equal(conversationListStyle({ groupDm: false, navigationStyle: 'tree' }), 'tree')
  assert.equal(conversationListStyle({ groupDm: false, navigationStyle: 'classic' }), 'classic')
  // What the page then draws for a group DM that holds a conversation, on a Tree reader's screen.
  const groupDm = {
    agentDm: true,
    hasConversations: true,
    navigationStyle: conversationListStyle({ groupDm: true, navigationStyle: 'tree' }),
  } as const
  assert.equal(isConversationsColumnShown({ ...groupDm, columnFits: true }), true)
  assert.equal(isConversationsTabAvailable({ ...groupDm, columnFits: false }), true)
})

test('the DM’s "does it hold a conversation" read is the page the reader’s list reads', () => {
  assert.equal(dmConversationsPageSize('tree'), SIDEBAR_TREE_PAGE_SIZE)
  assert.equal(dmConversationsPageSize('classic'), 30)
})

test('the latest-conversation read is an entry of its own, inside the list’s family', () => {
  // Asking for the latest never re-reads a list someone has paged deep, and
  // every invalidation of the agent's list still reaches it.
  const latest = agentKeys.latestConversation('agent-1', 'room-1')
  assert.deepEqual(latest.slice(0, 3), [...agentKeys.conversations('agent-1')])
  for (const pageSize of [null, SIDEBAR_TREE_PAGE_SIZE, 30]) {
    assert.notDeepEqual(latest, agentKeys.roomConversations('agent-1', 'room-1', pageSize))
  }
})

const recordingClient = () => {
  const paths: string[] = []
  const client = {
    getPage: async (path: string) => {
      paths.push(path)
      return { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } }
    },
  } as unknown as ApiClient
  return { client, paths }
}

const firstPage = async (options: ReturnType<typeof agentConversationsInfiniteQueryOptions>) => {
  const queryFn = options.queryFn as unknown as (context: { pageParam: string | undefined }) => Promise<unknown>
  await queryFn({ pageParam: undefined })
}

test('the shared list keeps its one cache entry and the server’s page size', async () => {
  const { client, paths } = recordingClient()
  const options = agentConversationsInfiniteQueryOptions(client, 'agent-1')
  assert.deepEqual(options.queryKey, agentKeys.conversations('agent-1'))
  await firstPage(options)
  assert.deepEqual(paths, ['/api/agents/agent-1/conversations'])
})

test('a searched room list is its own entry, asked of the server', async () => {
  const { client, paths } = recordingClient()
  const room = { channelId: 'room-1', pageSize: 30, search: '  invoice march ' }
  const options = agentConversationsInfiniteQueryOptions(client, 'agent-1', room)
  assert.deepEqual(options.queryKey, agentKeys.roomConversations('agent-1', 'room-1', 30, 'invoice march'))
  // Still inside the list's family, so every refresh of the list reaches it.
  assert.deepEqual(options.queryKey.slice(0, 3), [...agentKeys.conversations('agent-1')])
  await firstPage(options)
  assert.deepEqual(paths, ['/api/agents/agent-1/conversations?channelId=room-1&limit=30&q=invoice+march'])

  // Unsearched, it is the room list the read cache keeps; blank is no search.
  const unsearched = agentConversationsInfiniteQueryOptions(client, 'agent-1', { ...room, search: '  ' })
  assert.deepEqual(unsearched.queryKey, agentKeys.roomConversations('agent-1', 'room-1', 30))
  // A different page size from the sidebar tree's: paging the column never
  // lengthens the tree.
  assert.notDeepEqual(unsearched.queryKey, agentKeys.roomConversations('agent-1', 'room-1', SIDEBAR_TREE_PAGE_SIZE))
})


test('the DM browser can search every authorized room without an ambient room filter', async () => {
  const { client, paths } = recordingClient()
  const options = agentConversationsInfiniteQueryOptions(client, 'agent-1', {
    channelId: null, pageSize: 30, search: '  plán projektu ',
  })
  assert.deepEqual(options.queryKey, agentKeys.browsedConversations('agent-1', 30, 'plán projektu'))
  await firstPage(options)
  assert.deepEqual(paths, ['/api/agents/agent-1/conversations?limit=30&q=pl%C3%A1n+projektu'])
})
