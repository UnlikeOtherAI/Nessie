import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  MutedConversationsList,
  mutedConversations,
  type MutedConversation,
} from '../src/pages/settings/notifications/MutedConversationsSection.js'
import { PushPreferenceCard } from '../src/pages/settings/notifications/notification-preference-controls.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

// Plan §9: Your settings › Notifications lists only the conversations that are
// muted, each with Unmute. It used to list every conversation with a switch and
// the raw visibility word for the ones that were not muted.

const conversation = (id: string, label: string, muted: boolean, type: 'dm' | 'standard' = 'standard') => ({
  id,
  label,
  muted,
  type,
  // A field the list must never print.
  visibility: 'private' as const,
}) as MutedConversation & { visibility: 'private' }

const channels = [
  conversation('c-1', 'release-notes', true),
  conversation('c-2', 'general', false),
  conversation('c-3', 'Ada Lovelace', true, 'dm'),
  conversation('c-4', 'design-review', true),
]

test('only muted conversations are listed, by name, and a saving change counts', () => {
  assert.deepEqual(mutedConversations(channels, {}).map((row) => row.id), ['c-3', 'c-4', 'c-1'])
  // An Unmute in flight leaves at once; a mute being saved elsewhere joins.
  assert.deepEqual(
    mutedConversations(channels, { 'c-1': false, 'c-2': true }).map((row) => row.id),
    ['c-3', 'c-4', 'c-2'],
  )
})

test('each muted conversation has Unmute, and no visibility word is shown', () => {
  const unmuted: string[] = []
  const markup = renderToStaticMarkup(createElement(MutedConversationsList, {
    conversations: mutedConversations(channels, {}),
    onUnmute: (channelId: string) => unmuted.push(channelId),
    pendingId: 'c-4',
  }))

  assert.match(markup, />#release-notes</)
  assert.match(markup, />#design-review</)
  // A direct message is named without the channel mark.
  assert.match(markup, />Ada Lovelace</)
  assert.doesNotMatch(markup, /#Ada Lovelace/)
  assert.doesNotMatch(markup, /general/)
  assert.doesNotMatch(markup, /\b(private|public|protected)\b/i)
  assert.equal(markup.match(/aria-label="Unmute /g)?.length, 3)
  // The one being saved says so and cannot be pressed twice.
  assert.match(markup, /aria-label="Unmute #design-review" class="[^"]*" disabled="" type="button">Unmuting…</)
  assert.doesNotMatch(markup, /role="switch"/)
})

test('with nothing muted, the section says where muting is done', () => {
  const markup = renderToStaticMarkup(createElement(MutedConversationsList, {
    conversations: [],
    onUnmute: () => undefined,
    pendingId: null,
  }))
  assert.match(markup, /Nothing is muted\./)
  // Named the way Details › Notifications names its switch.
  assert.match(markup, /open its Details and, under Notifications, turn on\s+“Mute this conversation”/)
})

const pushCard = (showBudgetAlerts: boolean) => renderToStaticMarkup(createElement(PushPreferenceCard, {
  disabled: false,
  pushAssignedWork: true,
  pushBudgetAlerts: true,
  pushClientsAttention: true,
  pushCodingSessions: true,
  pushEnabled: true,
  pushMentions: true,
  pushMessages: true,
  pushShowMessagePreviews: true,
  pushPublishedKnowledge: true,
  pushTriggerHealth: true,
  setPushAssignedWork: () => undefined,
  setPushBudgetAlerts: () => undefined,
  setPushClientsAttention: () => undefined,
  setPushCodingSessions: () => undefined,
  setPushEnabled: () => undefined,
  setPushMentions: () => undefined,
  setPushMessages: () => undefined,
  setPushShowMessagePreviews: () => undefined,
  setPushPublishedKnowledge: () => undefined,
  setPushTriggerHealth: () => undefined,
  showBudgetAlerts,
}))

test('the Budget alerts toggle is offered to an owner only', () => {
  assert.match(pushCard(true), />Budget alerts</)
  assert.doesNotMatch(pushCard(false), /Budget alerts/)
  // Every other kind stays for everyone.
  assert.match(pushCard(false), />Mentions</)
  assert.match(pushCard(false), />Scheduled task failures</)
  assert.match(pushCard(false), />Clients that need attention</)
  assert.match(pushCard(false), />Coding sessions</)
  assert.match(pushCard(false), /Show message text/)
})
