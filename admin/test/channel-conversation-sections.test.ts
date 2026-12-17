import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { AgentRecord } from '../src/lib/api-client'
import {
  CHANNEL_TABS, conversationTicketsProjectId, isConversationTriggersTabAvailable, isOwnDmConversation,
} from '../src/components/features/channels/channel-tabs'

/**
 * The sections a conversation of an agent DM has of its own
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors): Tickets
 * on a project conversation, and Triggers for the DM's person in any of its
 * conversations but General.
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
  const own = (overrides: Partial<Parameters<typeof isOwnDmConversation>[0]> = {}) => isOwnDmConversation({
    agentDm: true, conversation: schedule, groupDm: false, personalAssistant: false, ...overrides,
  })

  it('is theirs in a conversation something reports into', () => {
    assert.equal(own(), true)
    assert.equal(isConversationTriggersTabAvailable({
      conversationAgent: agent, isOrganizationAdmin: false, ownDmConversation: own(),
    }), true)
  })

  it('is theirs in a plain chat too: a one-off or manual trigger gives it no source, yet they may read it', () => {
    assert.equal(own({ conversation: chat }), true)
  })

  it('is not theirs in General, a group DM, a room, the Personal Assistant or before the record is read', () => {
    assert.equal(own({ conversation: { ...schedule, isGeneral: true } }), false)
    assert.equal(own({ groupDm: true }), false)
    assert.equal(own({ agentDm: false }), false)
    assert.equal(own({ personalAssistant: true }), false)
    assert.equal(own({ conversation: null }), false)
    assert.equal(isConversationTriggersTabAvailable({ conversationAgent: agent, isOrganizationAdmin: false }), false)
  })
})
