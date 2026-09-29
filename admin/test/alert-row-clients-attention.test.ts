import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()
const previousLanguage = i18n.language

// docs/plans/2026-09-28-comms/meta-channel-agents.md §7: the bell row names
// the channel or the customer and opens the place the cause is fixed.
const ENDPOINT_ID = '11111111-1111-4111-8111-111111111111'
const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222'

const clientsAlert = (
  summary: UserAlertRecord['clientsAttention'],
  ids: { commsConversationId?: string | null } = {},
): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  clientsAttention: summary,
  commsConversationId: ids.commsConversationId ?? null,
  commsEndpointId: ENDPOINT_ID,
  createdAt: '2026-09-28T12:00:00.000Z',
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'clients_attention',
  knowledgePageId: null,
  messageId: null,
  metadata: null,
  projectId: null,
  readAt: null,
  rootMessageId: null,
  taskId: null,
  threadId: null,
  triggerId: null,
  workflowRunId: null,
})

const reconnect = clientsAlert({
  reason: 'channel_needs_reconnecting', provider: 'instagram',
  channelLabel: 'Knihkupectví Přístav', customerLabel: null, agentName: null,
})
const help = clientsAlert({
  reason: 'agent_needs_help', provider: 'facebook',
  channelLabel: 'Harbour Books', customerLabel: 'Jiří Dvořák', agentName: 'Jūno',
}, { commsConversationId: CONVERSATION_ID })
const paused = clientsAlert({
  reason: 'auto_replies_paused', provider: 'facebook',
  channelLabel: 'Harbour Books', customerLabel: 'さくら 田中', agentName: null,
}, { commsConversationId: CONVERSATION_ID })

const line = (alert: UserAlertRecord): string => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('a Clients alert names the channel or the customer', () => {
  assert.match(line(reconnect), />Knihkupectví Přístav on Instagram needs reconnecting</)
  assert.match(line(help), />Jūno needs help with Jiří Dvořák</)
  assert.match(line(paused), />Automatic replies to さくら 田中 are paused</)
})

test('a Clients alert without a name still reads as a sentence', () => {
  const nameless = (alert: UserAlertRecord): UserAlertRecord => ({
    ...alert,
    clientsAttention: alert.clientsAttention
      ? { ...alert.clientsAttention, customerLabel: null, agentName: null }
      : null,
  })
  assert.match(line(nameless(help)), />An agent needs help with a customer</)
  assert.match(line(nameless(paused)), />Automatic replies to a customer are paused</)
  assert.match(line(clientsAlert(null)), />A Clients channel needs attention</)
})

test('a Clients alert follows the active locale, with the names left as written', async () => {
  try {
    await i18n.changeLanguage('cs')
    assert.match(line(reconnect), />Kanál Knihkupectví Přístav \(Instagram\) je třeba znovu připojit</)
    assert.match(line(help), />Jūno potřebuje pomoc se zákazníkem: Jiří Dvořák</)
    assert.match(line(paused), />Automatické odpovědi zákazníkovi jsou pozastavené: さくら 田中</)
    await i18n.changeLanguage('de')
    assert.match(line(reconnect), />Knihkupectví Přístav auf Instagram muss neu verbunden werden</)
    assert.match(line(help), />Jūno braucht Hilfe bei einer Kundenanfrage: Jiří Dvořák</)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})

const TRIGGER_ID = '44444444-4444-4444-8444-444444444444'

/** A `trigger_health` row of the agent answering a Clients channel (event-triggers.md §7). */
const stopped: UserAlertRecord = {
  ...clientsAlert(null),
  kind: 'trigger_health',
  triggerId: TRIGGER_ID,
  clientsChannel: { provider: 'facebook', channelLabel: 'Knihkupectví Přístav' },
}

test('a Clients channel\'s stopped agent is named by its channel and opens the channel\'s page', async () => {
  try {
    await i18n.changeLanguage('en-GB')
    assert.match(line(stopped), />The agent answering Knihkupectví Přístav on Facebook stopped</)
    assert.deepEqual(getAlertLink(stopped), { to: `/comms/accounts/${ENDPOINT_ID}` },
      'where its managers turn it back on, not the owner-only Triggers page')
    await i18n.changeLanguage('cs')
    assert.match(line(stopped), />Agent, který odpovídá na kanálu Knihkupectví Přístav \(Facebook\), se zastavil</)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
  const other = { ...stopped, commsEndpointId: null, clientsChannel: null }
  assert.match(line(other), />A scheduled task stopped running</, 'any other trigger reads as before')
  assert.deepEqual(getAlertLink(other), { to: `/admin/automations/triggers/${TRIGGER_ID}` })
})

test('a Clients alert opens the place its cause is fixed', () => {
  assert.deepEqual(getAlertLink(reconnect), { to: `/comms/accounts/${ENDPOINT_ID}` })
  assert.deepEqual(getAlertLink(help), { to: `/comms/conversations/${CONVERSATION_ID}` })
  assert.deepEqual(getAlertLink(paused), { to: `/comms/conversations/${CONVERSATION_ID}` })
  // A row whose summary could not be read still opens Clients.
  assert.deepEqual(getAlertLink(clientsAlert(null)), { to: '/comms' })
  assert.deepEqual(getAlertLink(clientsAlert(null, { commsConversationId: CONVERSATION_ID })), { to: '/comms' })
})
