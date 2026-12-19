import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { AgentRecord } from '../src/lib/api-client'
import {
  CHANNEL_TABS, conversationTicketsProjectId, isConversationTriggersTabAvailable, isOwnDmConversation,
} from '../src/components/features/channels/channel-tabs'
import { readsConversationSources, triggerReaderOf } from '../src/components/features/agents/trigger-reader'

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
const assistant = { ...agent, agentKind: 'personal_assistant', id: 'pa', systemManaged: true } as unknown as AgentRecord
const designer = { ...agent, agentKind: 'shared', id: 'designer', systemManaged: true,
  systemSlug: 'agent_designer' } as unknown as AgentRecord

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
    agentDm: true, conversation: schedule, groupDm: false, ...overrides,
  })
  const tab = (conversationAgent: AgentRecord, isOrganizationAdmin: boolean, ownDmConversation = own()) =>
    isConversationTriggersTabAvailable({ conversationAgent, isOrganizationAdmin, ownDmConversation })

  it('is theirs in a conversation something reports into', () => {
    assert.equal(own(), true)
    assert.equal(tab(agent, false), true)
  })

  it('is theirs in a plain chat too: a one-off or manual trigger gives it no source, yet they may read it', () => {
    assert.equal(own({ conversation: chat }), true)
  })

  it('is theirs with the Personal Assistant and a built-in agent too, a member\'s and an admin\'s alike', () => {
    for (const conversationAgent of [assistant, designer]) {
      assert.equal(tab(conversationAgent, false), true, conversationAgent.id)
      assert.equal(tab(conversationAgent, true), true, conversationAgent.id)
    }
  })

  it('is not theirs in General, a group DM, a room or before the record is read', () => {
    assert.equal(own({ conversation: { ...schedule, isGeneral: true } }), false)
    assert.equal(own({ groupDm: true }), false)
    assert.equal(own({ agentDm: false }), false)
    assert.equal(own({ conversation: null }), false)
    assert.equal(isConversationTriggersTabAvailable({ conversationAgent: agent, isOrganizationAdmin: false }), false)
    assert.equal(tab(assistant, false, false), false, 'the Personal Assistant\'s General is not a conversation of it')
  })

  it('elsewhere is an owner\'s or admin\'s, for an agent that holds triggers, as before', () => {
    assert.equal(tab(agent, true, false), true)
    assert.equal(tab(assistant, true, false), true)
    assert.equal(tab(designer, true, false), false)
    assert.equal(tab(agent, false, false), false)
  })
})

describe('what the Triggers section reads in the DM person\'s own conversation', () => {
  const here = { channelId: 'dm', ownConversation: true, threadId: 'thread' }

  it('reads what reports there for everyone whose conversation it is, the Personal Assistant\'s included', () => {
    assert.equal(readsConversationSources(here), true)
    assert.equal(readsConversationSources({ ...here, ownConversation: false }), false)
    assert.equal(readsConversationSources({ ...here, dashboardId: 'dashboard' }), false)
  })

  it('reads the triggers each reader may: managed, their own on the Personal Assistant, or the ones they set up', () => {
    assert.equal(triggerReaderOf(agent, true, here), 'manager')
    assert.equal(triggerReaderOf(assistant, true, here), 'manager')
    assert.equal(triggerReaderOf(agent, false, here), 'dmPerson')
    assert.equal(triggerReaderOf(assistant, false, here), 'personal')
    assert.equal(triggerReaderOf(designer, false, here), 'dmPerson')
  })

  it('reads no trigger list for an admin with a built-in agent that holds none, only what reports there', () => {
    assert.equal(triggerReaderOf(designer, true, here), null)
    assert.equal(triggerReaderOf(designer, true, {}), 'manager', 'the agent\'s own page is unchanged')
  })

  it('reads nothing of an agent\'s triggers in a room that is not their DM, for a member', () => {
    assert.equal(triggerReaderOf(agent, false, { ...here, ownConversation: false }), null)
  })
})
