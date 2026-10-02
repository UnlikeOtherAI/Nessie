import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { AgentRecord, ChannelRecord } from '../src/lib/api-client'
import {
  availableChatTools,
  chatToolDoorway,
  chatToolHeaderActions,
  isSelfConversation,
  resolveChatToolAgents,
} from '../src/components/features/channels/tool-rail/chat-tools'

/**
 * A person's conversation with themselves carries the agent tool rail with
 * its Browser alone, for their direct use of the browser
 * (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
 * step 3). It is the one person-to-person conversation that does: a direct
 * message with anybody else, a group, or a system room has no rail at all.
 */

const VIEWER = 'user-viewer'

type ChannelShape = Pick<ChannelRecord, 'dmUserId' | 'isGroupDm' | 'systemChannelType' | 'type'>

const channel = (overrides: Partial<ChannelShape> = {}): ChannelShape => ({
  dmUserId: VIEWER,
  isGroupDm: false,
  systemChannelType: null,
  type: 'dm',
  ...overrides,
} as ChannelShape)

const agent = (overrides: Partial<AgentRecord> = {}): AgentRecord => ({
  browserEnabled: true,
  channelIds: [],
  id: 'agent-1',
  lastActivityAt: new Date(0).toISOString(),
  name: 'Agent',
  role: 'Helps',
  status: 'idle',
  systemManaged: false,
  todosEnabled: false,
  ...overrides,
} as AgentRecord)

/** What the channels page computes for a room: its agents, then the self flag. */
const railFor = (shape: ChannelShape | null, boundAgents: AgentRecord[] = []) => {
  const agents = resolveChatToolAgents({
    boundAgents,
    conversationAgent: null,
    conversationThreadAgent: null,
    inConversation: false,
  })
  const selfBrowser = isSelfConversation(shape, VIEWER) && agents.length === 0
  return {
    header: chatToolHeaderActions({ agents, onOpenTool: () => undefined, selfBrowser, single: true }),
    rail: chatToolDoorway({ hasToolAgents: agents.length > 0 || selfBrowser, single: false }),
    tools: availableChatTools(agents, false, selfBrowser).map((tool) => tool.id),
  }
}

describe('the self-conversation’s tool rail', () => {
  it('shows the Browser alone in the viewer’s conversation with themselves', () => {
    const self = railFor(channel())
    assert.deepEqual(self.tools, ['browser'])
    assert.equal(self.rail, 'rail')
    // On a phone the header carries it instead, so it always has a doorway.
    assert.deepEqual(self.header.map((action) => action.id), ['chat-tool-browser'])
  })

  it('shows no rail in any other person-to-person conversation', () => {
    for (const shape of [
      channel({ dmUserId: 'user-colleague' }),
      channel({ isGroupDm: true }),
      channel({ systemChannelType: 'personal_assistant' }),
      channel({ type: 'standard', dmUserId: null }),
      null,
    ]) {
      const other = railFor(shape)
      assert.deepEqual(other.tools, [], JSON.stringify(shape))
      assert.equal(other.rail, 'none')
      assert.deepEqual(other.header, [])
    }
    // Nor for a signed-out reader.
    assert.equal(isSelfConversation(channel(), null), false)
  })

  it('leaves an agent conversation’s rail as it was', () => {
    assert.deepEqual(railFor(channel({ dmUserId: null }), [agent()]).tools, ['conversations', 'browser'])
    assert.deepEqual(availableChatTools([agent()], false, true).map((tool) => tool.id), ['conversations', 'browser'])
  })
})
