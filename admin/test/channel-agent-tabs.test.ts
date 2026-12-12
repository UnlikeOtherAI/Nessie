import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentRecord } from '../src/lib/api-client'
import {
  areConversationParticipantsSettled,
  CHANNEL_TABS,
  isAgentsTabAvailable,
  isConversationTriggersTabAvailable,
  isConversationTodosTabAvailable,
  resolveConversationAgent,
  RETIRED_CHANNEL_TABS,
} from '../src/components/features/channels/channel-tabs'

const agent = (overrides: Partial<AgentRecord> = {}): AgentRecord => ({
  channelIds: [],
  id: 'agent-1',
  lastActivityAt: new Date(0).toISOString(),
  name: 'KiloResearcher',
  role: 'Research assistant',
  status: 'idle',
  systemManaged: false,
  todosEnabled: false,
  ...overrides,
} as AgentRecord)

const conversation = {
  boundAgents: [] as AgentRecord[],
  isConversationSurface: true,
  isPersonalAssistantConversation: false,
  personalAssistantAgent: null as AgentRecord | null,
}

test('the sections a conversation can show include the agent-shaped ones', () => {
  for (const tab of ['to-dos', 'triggers'] as const) {
    assert.ok(CHANNEL_TABS.includes(tab), `${tab} must be a validated ?tab= value`)
  }
})

// The agent's own page holds what the Agent section showed. `useTabParam`
// reads a value the strip does not list as the section the conversation opens
// on (pinned in tab-param.test.ts and, for this strip, in
// channel-retired-tab.test.ts), so an old `?tab=agent` link needs no redirect —
// provided the value never becomes a section again without one.
test('the Agent section is retired: an old ?tab=agent names no section', () => {
  assert.deepEqual([...RETIRED_CHANNEL_TABS], ['agent'])
  const tabs: readonly string[] = CHANNEL_TABS
  for (const retired of RETIRED_CHANNEL_TABS) assert.equal(tabs.includes(retired), false)
})

test('a channel has no conversation agent, so it never shows an agent section', () => {
  const conversationAgent = resolveConversationAgent({
    ...conversation,
    boundAgents: [agent({ todosEnabled: true })],
    isConversationSurface: false,
  })
  assert.equal(conversationAgent, null)
  assert.equal(isConversationTodosTabAvailable(conversationAgent), false)
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent, isOrganizationAdmin: true }),
    false,
  )
  // …and it keeps its roster.
  assert.equal(
    isAgentsTabAvailable({
      boundAgentCount: 1,
      conversationAgent,
      isConversationSurface: false,
      isPersonalAssistantConversation: false,
    }),
    true,
  )
})

test('a DM with one agent shows that agent, and drops the roster of one', () => {
  const conversationAgent = resolveConversationAgent({
    ...conversation,
    boundAgents: [agent({ todosEnabled: true })],
  })
  assert.equal(conversationAgent?.id, 'agent-1')
  assert.equal(isConversationTodosTabAvailable(conversationAgent), true)
  assert.equal(
    isAgentsTabAvailable({
      boundAgentCount: 1,
      conversationAgent,
      isConversationSurface: true,
      isPersonalAssistantConversation: false,
    }),
    false,
  )
})

test('to-dos follow the agent’s own switch, not the fact that it is an agent', () => {
  const conversationAgent = resolveConversationAgent({
    ...conversation,
    boundAgents: [agent({ todosEnabled: false })],
  })
  assert.equal(conversationAgent?.id, 'agent-1')
  assert.equal(isConversationTodosTabAvailable(conversationAgent), false)
})

test('triggers are owner-only, because the trigger read is', () => {
  const conversationAgent = resolveConversationAgent({
    ...conversation,
    boundAgents: [agent()],
  })
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent, isOrganizationAdmin: true }),
    true,
  )
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent, isOrganizationAdmin: false }),
    false,
  )
})

test('a group conversation carrying two agents has no single subject', () => {
  const conversationAgent = resolveConversationAgent({
    ...conversation,
    boundAgents: [agent(), agent({ id: 'agent-2', name: 'Second' })],
  })
  assert.equal(conversationAgent, null)
  // It falls back to the roster, which is what a two-agent room needs.
  assert.equal(
    isAgentsTabAvailable({
      boundAgentCount: 2,
      conversationAgent,
      isConversationSurface: true,
      isPersonalAssistantConversation: false,
    }),
    true,
  )
})

// The tab and `GET /api/v1/workflows/agents/:id/triggers` agree (Rule zero): the route
// answers an owner on the Personal Assistant with their own triggers on it, and
// answers "not found" on every other built-in agent, which holds none.
test('the Personal Assistant conversation offers an owner its Triggers; a global agent\'s does not', () => {
  const pa = agent({ agentKind: 'personal_assistant', id: 'pa', systemManaged: true })
  const paConversation = resolveConversationAgent({
    ...conversation,
    isPersonalAssistantConversation: true,
    personalAssistantAgent: pa,
  })
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent: paConversation, isOrganizationAdmin: true }),
    true,
  )
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent: paConversation, isOrganizationAdmin: false }),
    false,
  )

  const designer = agent({ agentKind: 'shared', id: 'designer', systemManaged: true, systemSlug: 'agent_designer' })
  const designerConversation = resolveConversationAgent({ ...conversation, boundAgents: [designer] })
  assert.equal(designerConversation?.id, 'designer')
  assert.equal(
    isConversationTriggersTabAvailable({ conversationAgent: designerConversation, isOrganizationAdmin: true }),
    false,
  )
})

test('the Personal Assistant DM is its agent, and never flashes a roster first', () => {
  const pa = agent({ id: 'pa', name: 'Personal Assistant', systemManaged: true })
  assert.equal(
    resolveConversationAgent({
      ...conversation,
      isPersonalAssistantConversation: true,
      personalAssistantAgent: pa,
    })?.id,
    'pa',
  )
  // Before its own read lands there is no agent yet — and still no roster,
  // even though a presence row would otherwise satisfy the roster's own test.
  assert.equal(
    isAgentsTabAvailable({
      boundAgentCount: 0,
      conversationAgent: null,
      isConversationSurface: true,
      isPersonalAssistantConversation: true,
      personalAssistantPresenceCount: 1,
    }),
    false,
  )
})

test('a person-to-person DM has no agent to open, and no roster', () => {
  const conversationAgent = resolveConversationAgent(conversation)
  assert.equal(conversationAgent, null)
  assert.equal(
    isAgentsTabAvailable({
      boundAgentCount: 0,
      conversationAgent,
      isConversationSurface: true,
      isPersonalAssistantConversation: false,
    }),
    false,
  )
})

const settledReads = {
  agentsPending: false,
  channelsPending: false,
  isPersonalAssistantConversation: false,
  personalAssistantPending: false,
  systemAgentsPending: false,
}

test('a global agent’s DM holds its tab until the built-in agents read lands', () => {
  // The Agent Designer is absent from GET /api/v1/agents and arrives with the
  // `scope=all` read. Settling without it made the DM agent-less for a beat,
  // and `useChannelTab` rewrote a reloaded `?tab=to-dos` to Messages.
  assert.equal(
    areConversationParticipantsSettled({ ...settledReads, systemAgentsPending: true }),
    false,
  )
  assert.equal(areConversationParticipantsSettled(settledReads), true)
})

test('the Personal Assistant’s own read holds only its own DM', () => {
  const pending = { ...settledReads, personalAssistantPending: true }
  assert.equal(
    areConversationParticipantsSettled({ ...pending, isPersonalAssistantConversation: true }),
    false,
  )
  assert.equal(areConversationParticipantsSettled(pending), true)
})

test('the channel and ordinary agent reads hold every conversation', () => {
  assert.equal(areConversationParticipantsSettled({ ...settledReads, channelsPending: true }), false)
  assert.equal(areConversationParticipantsSettled({ ...settledReads, agentsPending: true }), false)
})
