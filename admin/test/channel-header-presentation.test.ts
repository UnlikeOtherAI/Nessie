import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createInstance } from 'i18next'
import { CallRecordSchema } from '@nessie/schemas'

import english from '../src/i18n/locales/en-GB/channels.json'
import type { ChannelRecord } from '../src/lib/api-client'
import {
  channelCallHeaderAction,
  channelComposerPlaceholder,
  resolveChannelRoomTitle,
  resolveUserDmLabel,
} from '../src/components/features/channels/channel-header-presentation'

const here = dirname(fileURLToPath(import.meta.url))
const source = (relative: string): string =>
  readFileSync(resolve(here, '../src', relative), 'utf8')

const VIEWER_ID = '00000000-0000-4000-8000-000000000001'
const COLLEAGUE_ID = '00000000-0000-4000-8000-000000000002'

const channel = (overrides: Partial<ChannelRecord> = {}): ChannelRecord => ({
  id: '00000000-0000-4000-8000-000000000010' as ChannelRecord['id'],
  label: 'Direct Message',
  type: 'dm',
  visibility: 'private',
  organizationId: '00000000-0000-4000-8000-000000000000' as ChannelRecord['organizationId'],
  teamId: '00000000-0000-4000-8000-000000000003' as ChannelRecord['teamId'],
  defaultThreadId: '00000000-0000-4000-8000-000000000011' as ChannelRecord['defaultThreadId'],
  dmUserId: VIEWER_ID as ChannelRecord['dmUserId'],
  isGroupDm: false,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  ...overrides,
})

const identityT = (key: string): string => key
const noop = () => {}

test('resolveUserDmLabel resolves live display name for self-DM and 1:1 DM even when channel.label is Direct Message', () => {
  const selfDm = channel({ dmUserId: VIEWER_ID as ChannelRecord['dmUserId'], label: 'Direct Message' })
  assert.equal(
    resolveUserDmLabel(selfDm, [{ id: VIEWER_ID, displayName: 'Ondra Rafaj' }]),
    'Ondra Rafaj',
  )
  // Falls back to viewer session identity before channelUsers finishes loading.
  assert.equal(
    resolveUserDmLabel(selfDm, [], { id: VIEWER_ID, displayName: 'Ondra Rafaj' }),
    'Ondra Rafaj',
  )

  const peerDm = channel({ dmUserId: COLLEAGUE_ID as ChannelRecord['dmUserId'], label: 'Direct Message' })
  assert.equal(
    resolveUserDmLabel(peerDm, [
      { id: VIEWER_ID, displayName: 'Ondra Rafaj' },
      { id: COLLEAGUE_ID, displayName: 'Jakub Rafaj' },
    ]),
    'Jakub Rafaj',
  )

  // Non-DM rooms and agent DMs do not use user DM label resolution.
  assert.equal(
    resolveUserDmLabel(channel({ type: 'standard', dmUserId: null, label: 'random' }), []),
    null,
  )
  assert.equal(
    resolveUserDmLabel(channel({ dmUserId: null, label: 'Research Agent' }), []),
    null,
  )
})

test('resolveChannelRoomTitle shows live person name for self-DM and preserves PA, external agent, and room titles', () => {
  assert.equal(
    resolveChannelRoomTitle({
      activeChannel: channel({ dmUserId: VIEWER_ID as ChannelRecord['dmUserId'], label: 'Direct Message' }),
      channelUsers: [],
      externalAgentIdentity: null,
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: false,
      t: identityT,
      viewerUser: { id: VIEWER_ID, displayName: 'Ondra Rafaj' },
    }),
    'Ondra Rafaj',
  )

  assert.equal(
    resolveChannelRoomTitle({
      activeChannel: channel({ type: 'standard', dmUserId: null, label: 'random' }),
      channelUsers: [{ id: VIEWER_ID, displayName: 'Ondra Rafaj' }],
      externalAgentIdentity: null,
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: false,
      t: identityT,
      viewerUser: { id: VIEWER_ID, displayName: 'Ondra Rafaj' },
    }),
    'random',
  )

  assert.equal(
    resolveChannelRoomTitle({
      activeChannel: channel({ systemChannelType: 'personal_assistant', dmUserId: null }),
      channelUsers: [],
      externalAgentIdentity: null,
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: true,
      t: identityT,
      viewerUser: { id: VIEWER_ID, displayName: 'Ondra Rafaj' },
    }),
    'header.personalAssistant',
  )
})

test('a renamed agent is the addressee while explicit room titles and group names stay intact', async () => {
  const language = createInstance()
  await language.init({ lng: 'en-GB', resources: { 'en-GB': { channels: english } } })
  const conversationAgent = { name: 'Renamed researcher' }
  const heading = (activeChannel: ChannelRecord) => resolveChannelRoomTitle({
    activeChannel, conversationAgent, channelUsers: [], externalAgentIdentity: null,
    isExternalAgentConversation: false, isPersonalAssistantConversation: false, t: identityT,
  })
  const prompt = (room: ChannelRecord, threadAgent: { name: string } | null = null) =>
    channelComposerPlaceholder({
      channel: room, conversationAgent, threadAgent, personalAssistant: false, users: [],
      t: language.getFixedT('en-GB', 'channels'),
    })
  const home = channel({ label: 'Old researcher', dmUserId: null, slug: null })
  assert.equal(heading(home), 'Renamed researcher')
  assert.equal(prompt(home), 'Message Renamed researcher')
  const named = { ...home, slug: 'briefs', label: 'Briefs' }
  assert.equal(heading(named), 'Briefs')
  assert.equal(prompt(named), 'Message Renamed researcher')
  const group = { ...home, isGroupDm: true, label: 'Working group' }
  assert.equal(heading(group), 'Working group')
  assert.equal(prompt(group), 'Message Working group')
  assert.equal(prompt(group, { name: 'Editor' }), 'Message Editor')
  assert.equal(heading(channel({ label: 'Colleague' })), 'Colleague')
})

test('channelCallHeaderAction hides the call button in a self-DM', () => {
  const action = channelCallHeaderAction({
    activeCall: null,
    activeChannel: channel({ dmUserId: VIEWER_ID as ChannelRecord['dmUserId'] }),
    callEligible: false,
    callStarting: false,
    isExternalAgentConversation: false,
    isPersonalAssistantConversation: false,
    onCallButton: noop,
    t: identityT,
    viewerUserId: VIEWER_ID,
    voiceCallActive: false,
    voiceCallSupported: false,
  })
  assert.equal(action, null)
})

test('channelCallHeaderAction uses callNeedsMembers instead of humanCallsOnly on shared team channels with fewer than 2 people', () => {
  const action = channelCallHeaderAction({
    activeCall: null,
    activeChannel: channel({ type: 'standard', dmUserId: null, label: 'random' }),
    callEligible: false,
    callStarting: false,
    isExternalAgentConversation: false,
    isPersonalAssistantConversation: false,
    onCallButton: noop,
    t: identityT,
    viewerUserId: VIEWER_ID,
    voiceCallActive: false,
    voiceCallSupported: false,
  })
  assert.ok(action)
  assert.equal(action.label, 'header.callNeedsMembers')
  assert.equal('disabled' in action && action.disabled, true)
})

test('channelCallHeaderAction keeps humanCallsOnly for agent-only conversations without voice support', () => {
  const cases = [
    {
      activeChannel: channel({ systemChannelType: 'personal_assistant', dmUserId: null }),
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: true,
    },
    {
      activeChannel: channel({ systemChannelType: 'external_agent', dmUserId: null }),
      isExternalAgentConversation: true,
      isPersonalAssistantConversation: false,
    },
    {
      activeChannel: channel({ systemChannelType: 'system_agent', dmUserId: null }),
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: false,
    },
    {
      activeChannel: channel({ dmUserId: null, isGroupDm: false, type: 'dm' }),
      isExternalAgentConversation: false,
      isPersonalAssistantConversation: false,
    },
  ]

  for (const item of cases) {
    const action = channelCallHeaderAction({
      activeCall: null,
      activeChannel: item.activeChannel,
      callEligible: false,
      callStarting: false,
      isExternalAgentConversation: item.isExternalAgentConversation,
      isPersonalAssistantConversation: item.isPersonalAssistantConversation,
      onCallButton: noop,
      t: identityT,
      viewerUserId: VIEWER_ID,
      voiceCallActive: false,
      voiceCallSupported: false,
    })
    assert.ok(action)
    assert.equal(action.label, 'header.humanCallsOnly')
    assert.equal('disabled' in action && action.disabled, true)
  }
})

test('channelCallHeaderAction enables Start a call on eligible channels and voice call on supported agents', () => {
  const roomAction = channelCallHeaderAction({
    activeCall: null,
    activeChannel: channel({ type: 'standard', dmUserId: null, label: 'general' }),
    callEligible: true,
    callStarting: false,
    isExternalAgentConversation: false,
    isPersonalAssistantConversation: false,
    onCallButton: noop,
    t: identityT,
    viewerUserId: VIEWER_ID,
    voiceCallActive: false,
    voiceCallSupported: false,
  })
  assert.ok(roomAction)
  assert.equal(roomAction.label, 'header.startCall')
  assert.equal('disabled' in roomAction && roomAction.disabled, false)

  const voiceAction = channelCallHeaderAction({
    activeCall: null,
    activeChannel: channel({ systemChannelType: 'personal_assistant', dmUserId: null }),
    callEligible: false,
    callStarting: false,
    isExternalAgentConversation: false,
    isPersonalAssistantConversation: true,
    onCallButton: noop,
    t: identityT,
    viewerUserId: VIEWER_ID,
    voiceCallActive: false,
    voiceCallSupported: true,
  })
  assert.ok(voiceAction)
  assert.equal(voiceAction.label, 'header.callAssistant')
  assert.equal('disabled' in voiceAction && voiceAction.disabled, false)

  // Any other agent's conversation also takes a voice call, and it is not the assistant.
  const agentAction = channelCallHeaderAction({
    activeCall: null,
    activeChannel: channel({ dmUserId: null }),
    callEligible: false,
    callStarting: false,
    isExternalAgentConversation: false,
    isPersonalAssistantConversation: false,
    onCallButton: noop,
    t: identityT,
    viewerUserId: VIEWER_ID,
    voiceCallActive: false,
    voiceCallSupported: true,
  })
  assert.ok(agentAction)
  assert.equal(agentAction.label, 'header.voiceCall')
})

test('closing a meeting leaves its controls reachable only for the caller and accepted participants', () => {
  const room = channel({ type: 'standard', dmUserId: null })
  const meetingUri = 'https://meet.example/room'
  let opened = 0
  const actionFor = (
    caller: string, status: 'ringing' | 'active', reply: 'ringing' | 'accepted' | 'declined',
    invitee: string = caller === VIEWER_ID ? COLLEAGUE_ID : VIEWER_ID,
  ) =>
    channelCallHeaderAction({
      activeCall: CallRecordSchema.parse({
        id: '00000000-0000-4000-8000-000000000012', channelId: room.id, channelName: room.label,
        roomId: null, provider: 'jitsi', meetingUri, status, startedById: caller, startedByDisplayName: null,
        startedAt: room.createdAt, ringExpiresAt: null, endedAt: null, revision: 1, participants: [],
        invites: [{ userId: invitee, displayName: null, state: reply, respondedAt: null }],
      }),
      activeChannel: room, callEligible: false, callStarting: false,
      isExternalAgentConversation: false, isPersonalAssistantConversation: false,
      onCallButton: () => { opened++ }, t: identityT, viewerUserId: VIEWER_ID,
      voiceCallActive: false, voiceCallSupported: false,
    })
  for (const status of ['ringing', 'active'] as const) {
    const action = actionFor(VIEWER_ID, status, 'ringing')
    assert.ok(action && 'onSelect' in action && !action.disabled)
    action.onSelect()
  }
  const accepted = actionFor(COLLEAGUE_ID, 'active', 'accepted')
  assert.ok(accepted && 'onSelect' in accepted && !accepted.disabled)
  accepted.onSelect()
  assert.equal(opened, 3)
  for (const guest of [
    actionFor(COLLEAGUE_ID, 'ringing', 'ringing'),
    actionFor(COLLEAGUE_ID, 'active', 'declined'),
    actionFor(COLLEAGUE_ID, 'active', 'accepted', '00000000-0000-4000-8000-000000000013'),
  ]) {
    assert.ok(guest?.kind === 'link')
    assert.equal(guest.href, meetingUri)
  }
})

test('ChannelHeader delegates room title and call action to channel-header-presentation', () => {
  const header = source('components/features/channels/ChannelHeader.tsx')
  assert.match(header, /resolveChannelRoomTitle\(/)
  assert.match(header, /channelCallHeaderAction\(/)
})
