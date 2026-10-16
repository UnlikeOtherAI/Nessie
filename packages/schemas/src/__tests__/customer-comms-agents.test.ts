import assert from 'node:assert/strict'
import test from 'node:test'

import { UserAlertKindSchema, UserAlertRecordSchema } from '../alert-records.js'
import {
  CLIENTS_AGENT_REPLY_CAPS,
  CLIENTS_REPLY_PURPOSE,
  COMMS_AGENT_WAKE_TOPIC,
  CommsAgentModeSchema,
  CommsAgentWakeJobPayloadSchema,
  CommsAutomationSchema,
  CommsEndpointAgentCandidatesSchema,
  CommsEndpointAgentInputSchema,
  CommsEndpointAgentsSchema,
} from '../customer-comms-agents.js'
import { SystemChannelTypeSchema } from '../lifecycle.js'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('the agent vocabulary and bounds are the plan’s', () => {
  assert.deepEqual(CommsAgentModeSchema.options, ['on_request', 'draft', 'auto'])
  assert.equal(CLIENTS_REPLY_PURPOSE, 'clients.reply')
  assert.equal(COMMS_AGENT_WAKE_TOPIC, 'comms.agent.wake')
  assert.deepEqual(CLIENTS_AGENT_REPLY_CAPS, { perConversationPerHour: 8, perConversationPerDay: 30 })
  assert.equal(SystemChannelTypeSchema.safeParse('client_channel').success, true)
})

test('a wake payload names one conversation', () => {
  assert.equal(CommsAgentWakeJobPayloadSchema.safeParse({ conversationId: uuid(1) }).success, true)
  assert.equal(CommsAgentWakeJobPayloadSchema.safeParse({ conversationId: 'c-1' }).success, false)
})

test('a channel’s agents parse with their roles and authority', () => {
  const parsed = CommsEndpointAgentsSchema.parse({
    agents: [
      {
        agentId: uuid(1), name: 'Juno', visibility: 'team', mode: 'auto', authorized: true,
        questionChannels: [{ id: uuid(4), label: 'Questions', project: null }],
      },
      { agentId: uuid(2), name: 'Šárka', visibility: 'private', mode: 'on_request', authorized: false },
    ],
    roomChannelId: uuid(3),
  })
  assert.equal(parsed.agents[1]!.authorized, false)
  assert.equal(parsed.agents[0]!.questionChannels[0]!.project, null)
  assert.equal(CommsEndpointAgentsSchema.safeParse({
    agents: [{ agentId: uuid(1), name: 'Juno', visibility: 'org', mode: 'auto', authorized: true }],
    roomChannelId: null,
  }).success, false)
  assert.equal(CommsEndpointAgentsSchema.safeParse({
    agents: [{ agentId: uuid(1), name: 'Juno', visibility: 'team', mode: 'solo', authorized: true }],
    roomChannelId: null,
  }).success, false)
})

test('agent candidates carry only who they are', () => {
  assert.equal(CommsEndpointAgentCandidatesSchema.safeParse({
    agents: [{ agentId: uuid(1), name: 'Juno', visibility: 'team' }],
  }).success, true)
  assert.equal(CommsEndpointAgentCandidatesSchema.safeParse({
    agents: [{ agentId: 'juno', name: 'Juno', visibility: 'team' }],
  }).success, false)
})

test('setting a role takes the role alone', () => {
  assert.equal(CommsEndpointAgentInputSchema.safeParse({ mode: 'draft' }).success, true)
  assert.equal(CommsEndpointAgentInputSchema.safeParse({ mode: null }).success, false)
  assert.equal(CommsEndpointAgentInputSchema.safeParse({ mode: 'draft', agentId: uuid(1) }).success, false)
})

test('automation parses every state and refuses a partial activity link', () => {
  for (const state of CommsAutomationSchema.shape.state.options) {
    assert.equal(CommsAutomationSchema.safeParse({
      state, agent: null, mode: null, detail: null, activity: null, canResume: false,
    }).success, true, state)
  }
  assert.equal(CommsAutomationSchema.safeParse({
    state: 'working', agent: { id: uuid(1), name: 'Juno' }, mode: 'auto', detail: null,
    activity: { channelId: uuid(2) }, canResume: false,
  }).success, false)
})

const oldAlert = {
  id: uuid(10),
  kind: 'budget_alert',
  messageId: null,
  rootMessageId: null,
  threadId: null,
  channelId: null,
  channelLabel: null,
  projectId: null,
  taskId: null,
  knowledgePageId: null,
  triggerId: null,
  boardSourceId: null,
  workflowRunId: null,
  callId: null,
  metadata: null,
  actorUserId: null,
  actorAgentId: null,
  actorDisplayName: null,
  readAt: null,
  createdAt: '2026-09-28T10:00:00.000Z',
}

test('an alert record from before clients_attention still parses', () => {
  const parsed = UserAlertRecordSchema.parse(oldAlert)
  assert.equal(parsed.clientsAttention, undefined)
  assert.equal(parsed.commsEndpointId, undefined)
})

test('a clients_attention record carries what the bell row says', () => {
  assert.equal(UserAlertKindSchema.safeParse('clients_attention').success, true)
  const parsed = UserAlertRecordSchema.parse({
    ...oldAlert,
    kind: 'clients_attention',
    actorAgentId: uuid(4),
    commsEndpointId: uuid(11),
    commsConversationId: uuid(12),
    clientsAttention: {
      reason: 'agent_needs_help',
      provider: 'instagram',
      channelLabel: 'Harbour Books',
      customerLabel: 'Dana Whitfield',
      agentName: 'Juno',
    },
  })
  assert.equal(parsed.clientsAttention?.reason, 'agent_needs_help')
  assert.equal(UserAlertRecordSchema.safeParse({
    ...oldAlert,
    kind: 'clients_attention',
    clientsAttention: {
      reason: 'channel_needs_reconnecting', provider: 'myspace',
      channelLabel: 'Harbour Books', customerLabel: null, agentName: null,
    },
  }).success, false)
})
