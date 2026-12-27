import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { AgentMentionSchema } from '@nessie/schemas'
import enGBChannels from '../src/i18n/locales/en-GB/channels.json'

import type { ChannelRecord, UserRecord } from '../src/lib/api-client'
import {
  channelMayAskToInvite,
  mentionedPeople,
  mentionableUsers,
  openingMentions,
} from '../src/components/features/channels/mention-invite.js'
import {
  MentionInviteDialogBody,
  mentionAudienceChoice,
} from '../src/components/features/channels/MentionInviteDialog.js'
import { createAgentCardSurface } from '../src/components/features/channels/agent-card-surface.js'
import type { MentionInviteController } from '../src/components/features/channels/useMentionInviteGate.js'
import { buildUserMentionEntities } from '../src/components/features/channels/workspace/useChannelMentions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const CHANNEL = '00000000-0000-4000-8000-00000000c001'

const person = (
  id: string,
  displayName: string,
  over: Partial<UserRecord> = {},
): UserRecord => ({
  channelIds: [],
  createdAt: '2026-09-14T00:00:00.000Z',
  displayName,
  email: `${id}@example.com`,
  id,
  role: 'member',
  updatedAt: '2026-09-14T00:00:00.000Z',
  ...over,
})

const me = person('me', 'Ada Author', { channelIds: [CHANNEL] })
const member = person('member', 'Mia Member', { channelIds: [CHANNEL] })
const outsider = person('outsider', 'Otto Outsider')
const gone = person('gone', 'Dora Gone', { deactivatedAt: '2026-09-01T00:00:00.000Z' })
const directory = [me, member, outsider, gone]

test('every active person in the organisation is a mention candidate, not only the room', () => {
  assert.deepEqual(
    buildUserMentionEntities(mentionableUsers(directory)).map((entity) => entity.id),
    ['me', 'member', 'outsider'],
    'a non-member is offered; a deactivated member never is',
  )
  // The page hands the composer the whole directory, not the room's participants.
  const participants = readSource('../src/components/features/channels/workspace/useChannelParticipants.ts')
  assert.match(participants, /mentionUsers = useMemo\(\(\) => mentionableUsers\(users\)/)
  assert.doesNotMatch(
    readSource('../src/components/features/channels/workspace/useChannelMentions.tsx'),
    /channelUsers/,
    'mention candidates are no longer narrowed to channel participants',
  )
})

test('a picked identity wins over namesakes, shorter names, and agent tags', () => {
  const namesakes = [...directory, person('other', outsider.displayName!), person('short', 'Otto')]
  const text = '@Otto Outsider and @Mia Member'
  const range = { type: 'user', id: outsider.id, text: '@Otto Outsider', start: 0, end: 14 }
  assert.deepEqual(mentionedPeople(text, [range], namesakes).ids, ['outsider', 'member'])
  assert.deepEqual(mentionedPeople(text, [{ ...range, type: 'agent' }], namesakes).ids, ['member'])
  assert.equal(mentionedPeople(text, [], namesakes).ambiguous, true)
  assert.deepEqual(mentionedPeople('@Dora Gone', [], directory).ids, [])
  assert.deepEqual(buildUserMentionEntities(namesakes).filter(entity => entity.name === outsider.displayName)
    .map(entity => entity.detail), [outsider.email, 'other@example.com'])
})

test('a first message keeps a mention with the selected recipient even when a person shares an agent name', () => {
  const user = person('sam', 'Sam')
  const agentId = '50000000-0000-4000-8000-000000000001'
  const agent = AgentMentionSchema.parse({ type: 'agent', agentId })
  const tag = { type: 'agent', id: agentId, text: '@Sam', start: 0, end: 4 }
  const recipients = [{ kind: 'agent' as const, id: agentId }, { kind: 'user' as const, id: user.id }]
  assert.deepEqual(openingMentions('@Sam', [tag], [agent], recipients, [user], me.id), {
    agentMentions: [agent], channelMentionUserIds: [],
  })
  assert.deepEqual(openingMentions('@Sam', [tag], [agent], recipients.slice(1), [user], me.id), {
    agentMentions: [], channelMentionUserIds: [],
  }, 'removing an agent from To cannot readdress the tag to Sam')
  assert.deepEqual(openingMentions('@Sam ahoj @Sam', [tag], [agent], recipients, [user], me.id), {
    agentMentions: [agent], channelMentionUserIds: [user.id],
  })
})

test('only a standard channel can ask to invite someone', () => {
  const channel = { id: CHANNEL, label: 'finance', type: 'standard' } as ChannelRecord
  assert.equal(channelMayAskToInvite(channel), true)
  assert.equal(channelMayAskToInvite({ ...channel, type: 'dm' }), false)
  assert.equal(
    channelMayAskToInvite({ ...channel, systemChannelType: 'personal_assistant' } as ChannelRecord),
    false,
  )
  assert.equal(channelMayAskToInvite(null), false)
})

test('the sender sees the existing daylight A2UI card with only authorized quick choices', async () => {
  const testI18n = createInstance()
  await testI18n.init({ lng: 'en-GB', resources: { 'en-GB': { channels: enGBChannels } }, ns: ['channels'], defaultNS: 'channels' })
  for (const canInvite of [true, false]) {
    const prompt = { canInvite, channelLabel: 'finance', outsiders: [outsider], surfaceId: 'mention-audience/thread/draft' }
    const controller: MentionInviteController = { prompt, pending: false, error: null,
      onCancel: () => {}, onChoose: () => {} }
    const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n: testI18n },
      createElement(MentionInviteDialogBody, { controller, prompt })))
    const card = new JSDOM(html).window.document.querySelector('[data-testid="agent-card"][data-theme="daylight"]')
    assert.ok(card)
    assert.match(card.textContent!, /Outside #finance: Otto Outsider/)
    assert.ok(card.querySelector('[data-testid="agent-card-choice-option-audience-direct"]'))
    assert.ok(card.querySelector('[data-testid="agent-card-choice-option-audience-channel"]'))
    assert.equal(Boolean(card.querySelector('[data-testid="agent-card-choice-option-audience-invite"]')), canInvite)
    const choice = mentionAudienceChoice(canInvite, key => testI18n.t(key))
    const graph = () => createAgentCardSurface(prompt.surfaceId, { blocks: [choice], disabled: false,
      quickChoiceKey: 'audience', settled: false, values: {}, ownAnswers: {}, providedSecretKeys: [] },
      { provided: '', notProvided: '' }).surface
    assert.deepEqual(graph(), graph())
    assert.equal(graph().createSurface.components.find(node => node.id === 'field_audience')?.component, 'ChoicePicker')
  }
})

test('every composer renders the question it can hold a draft for', () => {
  const composer = readSource('../src/components/features/channels/ChannelComposer.tsx')
  assert.match(composer, /mentionInvite: MentionInviteController\n/, 'the prop is required')
  assert.match(composer, /<MentionInviteDialog controller=\{mentionInvite\} \/>/)
})
