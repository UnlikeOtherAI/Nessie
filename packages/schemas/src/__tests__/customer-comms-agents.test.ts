import assert from 'node:assert/strict'
import test from 'node:test'

import { UserAlertKindSchema, UserAlertRecordSchema } from '../alert-records.js'
import {
  CLIENTS_AGENT_REPLY_CAPS,
  CLIENTS_REPLY_PURPOSE,
  COMMS_AGENT_WAKE_TOPIC,
  ClientsRespondingAgentInputSchema,
  ClientsRespondingAgentRecordSchema,
  ClientsResponseModeSchema,
  ClientsTriggerStateSchema,
  CommsAgentWakeJobPayloadSchema,
  CommsAutomationSchema,
  CommsEndpointAgentCandidatesSchema,
} from '../customer-comms-agents.js'
import { SystemChannelTypeSchema } from '../lifecycle.js'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('the agent vocabulary and bounds are the plan’s', () => {
  assert.deepEqual(ClientsResponseModeSchema.options, ['suggest', 'automatic'])
  assert.deepEqual(ClientsTriggerStateSchema.options, ['live', 'paused', 'stopped'])
  assert.equal(CLIENTS_REPLY_PURPOSE, 'clients.reply')
  assert.equal(COMMS_AGENT_WAKE_TOPIC, 'comms.agent.wake')
  assert.deepEqual(CLIENTS_AGENT_REPLY_CAPS, { perConversationPerHour: 8, perConversationPerDay: 30 })
  assert.equal(SystemChannelTypeSchema.safeParse('client_channel').success, true)
})

test('a wake payload names one conversation', () => {
  assert.equal(CommsAgentWakeJobPayloadSchema.safeParse({ conversationId: uuid(1) }).success, true)
  assert.equal(CommsAgentWakeJobPayloadSchema.safeParse({ conversationId: 'c-1' }).success, false)
})

const respondingAgent = {
  triggerId: uuid(5),
  agentId: uuid(1),
  name: 'Juno',
  visibility: 'team',
  mode: 'automatic',
  instructions: { general: 'Odpovídej česky, krátce.' },
  state: 'stopped',
  healthReason: 'internal_event_authority_lost',
  healthDetail: 'The person who set this up no longer manages this channel.',
  installedBy: { userId: uuid(2), authorized: false },
  triggerPath: `/admin/automations/triggers/${uuid(5)}`,
}

test('a channel’s responding agent parses with its trigger’s state and its installer’s standing', () => {
  const parsed = ClientsRespondingAgentRecordSchema.parse({ agent: respondingAgent, roomChannelId: uuid(3) })
  assert.equal(parsed.agent?.state, 'stopped')
  assert.equal(parsed.agent?.installedBy.authorized, false)
  assert.equal(ClientsRespondingAgentRecordSchema.safeParse({ agent: null, roomChannelId: null }).success, true)
  assert.equal(ClientsRespondingAgentRecordSchema.safeParse({
    agent: { ...respondingAgent, mode: 'auto' }, roomChannelId: null,
  }).success, false, 'the access row’s modes are gone')
  assert.equal(ClientsRespondingAgentRecordSchema.safeParse({
    agent: { ...respondingAgent, state: 'on' }, roomChannelId: null,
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

test('choosing the responding agent takes the agent, the mode and optional instructions', () => {
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({ agentId: uuid(1), mode: 'suggest' }).success, true)
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({
    agentId: uuid(1), mode: 'automatic', instructions: { general: 'Be brief.' },
  }).success, true)
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({
    agentId: uuid(1), mode: 'automatic', instructions: null,
  }).success, true, 'null clears the instructions')
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({ agentId: uuid(1), mode: 'on_request' }).success, false)
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({ mode: 'suggest' }).success, false)
  assert.equal(ClientsRespondingAgentInputSchema.safeParse({
    agentId: uuid(1), mode: 'suggest', instructions: { general: '   ' },
  }).success, false)
})

test('automation parses every state, defaults the trigger notice and refuses a partial activity link', () => {
  for (const state of CommsAutomationSchema.shape.state.options) {
    assert.equal(CommsAutomationSchema.safeParse({
      state, agent: null, mode: null, detail: null, activity: null, canResume: false,
    }).success, true, state)
  }
  assert.equal(CommsAutomationSchema.shape.state.options.includes('paused_authority' as never), false)
  const stopped = CommsAutomationSchema.parse({
    state: 'trigger_paused', agent: null, mode: null, detail: null, activity: null, canResume: false,
  })
  assert.equal(stopped.triggerNotice, null)
  assert.equal(CommsAutomationSchema.safeParse({
    state: 'working', agent: { id: uuid(1), name: 'Juno' }, mode: 'automatic', detail: null,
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
