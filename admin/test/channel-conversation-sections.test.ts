import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { AgentRecord } from '../src/lib/api-client'
import {
  CHANNEL_TABS, conversationTicketsProjectId, isConversationTriggersTabAvailable, isOwnBoundConversation,
} from '../src/components/features/channels/channel-tabs'

/**
 * The sections a conversation of an agent DM has of its own
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors): Tickets
 * on a project conversation, and Triggers for the DM's person where something
 * reports in.
 */

const agent = { agentKind: 'standard', channelIds: [], id: 'agent', name: 'CTO', status: 'idle',
  systemManaged: false, todosEnabled: false } as unknown as AgentRecord
const project = { isGeneral: false, source: { kind: 'project' as const, projectId: 'project-1' } }
const schedule = { isGeneral: false, source: { kind: 'schedule' as const } }
const chat = { isGeneral: false, source: null }

describe('the Tickets section', () => {
  it('is a validated ?tab= value, after Messages', () => {
    assert.equal(CHANNEL_TABS.indexOf('tickets'), CHANNEL_TABS.indexOf('messages') + 1)
  })

  it('lists the project a conversation reports from, and nothing elsewhere', () => {
    assert.equal(conversationTicketsProjectId(project), 'project-1')
    assert.equal(conversationTicketsProjectId(schedule), null)
    assert.equal(conversationTicketsProjectId(chat), null)
    assert.equal(conversationTicketsProjectId(null), null)
    assert.equal(conversationTicketsProjectId({ ...project, isGeneral: true }), null)
  })

  it('has no section for a project the reader may not open (the record names none)', () => {
    assert.equal(conversationTicketsProjectId({ isGeneral: false, source: { kind: 'project' } }), null)
  })
})

describe('the Triggers section for the DM\'s person', () => {
  it('is theirs in a conversation something reports into', () => {
    const own = isOwnBoundConversation({ agentDm: true, conversation: schedule, groupDm: false })
    assert.equal(own, true)
    assert.equal(isConversationTriggersTabAvailable({
      conversationAgent: agent, isOrganizationAdmin: false, ownBoundConversation: own,
    }), true)
  })

  it('is not theirs in a plain chat, General, a group DM or a room', () => {
    assert.equal(isOwnBoundConversation({ agentDm: true, conversation: chat, groupDm: false }), false)
    assert.equal(isOwnBoundConversation({ agentDm: true, conversation: { ...schedule, isGeneral: true },
      groupDm: false }), false)
    assert.equal(isOwnBoundConversation({ agentDm: true, conversation: schedule, groupDm: true }), false)
    assert.equal(isOwnBoundConversation({ agentDm: false, conversation: schedule, groupDm: false }), false)
    assert.equal(isOwnBoundConversation({ agentDm: true, conversation: null, groupDm: false }), false)
    assert.equal(isConversationTriggersTabAvailable({ conversationAgent: agent, isOrganizationAdmin: false }), false)
  })
})
