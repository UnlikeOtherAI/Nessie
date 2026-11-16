import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { parseScreenBar } from '@nessie/screen-bar'
import type { AgentRecord } from '../src/lib/api-client'
import { chatToolHeaderActions } from '../src/components/features/channels/tool-rail/chat-tools'
import { toPublishedBar } from '../src/components/shared/screen-bar-actions'
import { readUntilComplete, type WideReadResult } from '../src/facades/threads/wide-read'

const agent = { browserEnabled: false, channelIds: [], id: 'agent-1', name: 'CTO', role: '' } as unknown as AgentRecord

describe('the Chats tool on a phone', () => {
  // On a single-column layout the rail is not drawn, and the header's Chats
  // tool is the only doorway: the room's unread in its other conversations
  // has to stand on it, in the web header and the native bar alike.
  it('carries the unread of the room’s other conversations', () => {
    const actions = chatToolHeaderActions({
      agents: [agent], onOpenTool: () => undefined, single: true, unread: { conversations: 7 },
    })
    const published = toPublishedBar({ title: 'General', leading: null, onBack: null, actions, navigate: () => {} })
    const chats = published.bar.items.find((item) => item.id === 'chat-tool-conversations')
    assert.equal(chats?.badge, 7)
    assert.ok(parseScreenBar(published.bar), 'the native bar accepts the count')
  })

  it('draws no count when nothing is waiting', () => {
    const actions = chatToolHeaderActions({
      agents: [agent], onOpenTool: () => undefined, single: true, unread: { conversations: 0 },
    })
    const published = toPublishedBar({ title: 'General', leading: null, onBack: null, actions, navigate: () => {} })
    assert.equal(published.bar.items.find((item) => item.id === 'chat-tool-conversations')?.badge, null)
  })
})

describe('reading a whole room or Threads', () => {
  const answers = (results: WideReadResult[]) => {
    let calls = 0
    return { call: async () => results[Math.min(calls++, results.length - 1)]!, calls: () => calls }
  }

  it('asks again while the server stopped at its bound and still read something', async () => {
    const server = answers([
      { complete: false, threadIds: ['a', 'b'] },
      { complete: true, threadIds: ['b', 'c'] },
    ])
    assert.deepEqual(await readUntilComplete(server.call), ['a', 'b', 'c'])
    assert.equal(server.calls(), 2)
  })

  it('stops when a call reads nothing, as when only withheld replies are left', async () => {
    const server = answers([{ complete: false, threadIds: [] }])
    assert.deepEqual(await readUntilComplete(server.call), [])
    assert.equal(server.calls(), 1)
  })

  it('gives up after a few rounds rather than pressing on for ever', async () => {
    const server = answers([{ complete: false, threadIds: ['a'] }])
    await readUntilComplete(server.call)
    assert.equal(server.calls(), 5)
  })
})
