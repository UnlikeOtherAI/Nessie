import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { ClientsRespondingAgent, CommsEndpoint } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { customerCommsKeys } from '../src/facades/comms/keys'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { ChannelAgentsSection } from '../src/pages/comms/ChannelAgentsSection'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The Clients channel page's Agents section (docs/plans/2026-09-28-comms/event-triggers.md
// §7, C§8.2): one responding agent — its mode in words, its trigger's state
// with the action each state offers, the trigger's page — and the chooser
// that installs or replaces it.

await initializeLocalization()

const ENDPOINT = '70000000-0000-4000-8000-000000000001'
const ROOM = '70000000-0000-4000-8000-000000000002'
const JUNO = '70000000-0000-4000-8000-000000000003'
const MIRA = '70000000-0000-4000-8000-000000000004'
const TRIGGER = '70000000-0000-4000-8000-000000000005'
const MANAGER = '70000000-0000-4000-8000-000000000006'

const endpoint = { id: ENDPOINT, label: 'Harbour Books' } as CommsEndpoint

const juno = (overrides: Partial<ClientsRespondingAgent> = {}): ClientsRespondingAgent => ({
  triggerId: TRIGGER, agentId: JUNO, name: 'Juno', visibility: 'team', mode: 'automatic', instructions: null,
  state: 'live', healthReason: null, healthDetail: null, installedBy: { userId: MANAGER, authorized: true },
  triggerPath: `/admin/automations/triggers/${TRIGGER}`, ...overrides,
})

const render = (agent: ClientsRespondingAgent | null, candidates = [{ agentId: MIRA, name: 'Mira', visibility: 'team' }]) => {
  const client = new QueryClient()
  // The room is made with the first agent: before one, neither the record nor the endpoint names it.
  const roomChannelId = agent ? ROOM : null
  client.setQueryData(customerCommsKeys.endpointAgents(ENDPOINT), { agent, roomChannelId })
  client.setQueryData(customerCommsKeys.endpointAgentCandidates(ENDPOINT), { agents: candidates })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ApiClientProvider client={{} as ApiClient}>
        <MemoryRouter><ChannelAgentsSection endpoint={{ ...endpoint, roomChannelId }} /></MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
}

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ')

test('a live agent: its mode in words, answering, Open trigger and Stop, and the chooser starting from it', async () => {
  await i18n.changeLanguage('en-GB')
  const markup = render(juno())
  const words = text(markup)
  assert.match(words, /Responding agent/)
  assert.match(words, /Juno/)
  assert.match(words, /Replies automatically · Answers new messages on its own\. It hands over when it can't help\./)
  assert.match(words, /Answering/)
  assert.match(markup, new RegExp(`href="/admin/automations/triggers/${TRIGGER}"[^>]*>Open trigger<`))
  assert.match(markup, />Stop</)
  assert.doesNotMatch(markup, />Turn back on</, 'nothing to turn back on while it answers')
  assert.match(markup, new RegExp(`href="/channels/${ROOM}"[^>]*>Open agent activity<`))
  assert.match(markup, new RegExp(`<option value="${JUNO}" selected="">Juno — Shared</option>`), 'the chooser starts from Juno')
  assert.match(markup, new RegExp(`<option value="${MIRA}">Mira — Shared</option>`))
  assert.match(markup, /<option value="automatic" selected="">Replies automatically<\/option>/)
  assert.match(markup, />Save</)
})

test('stopped by a person, and stopped by its health: each says so and offers Turn back on', async () => {
  await i18n.changeLanguage('en-GB')
  const paused = render(juno({ state: 'paused' }))
  assert.match(text(paused), /Stopped by a person/)
  assert.match(paused, />Turn back on</)
  assert.doesNotMatch(paused, />Stop</)
  const stopped = render(juno({
    state: 'stopped', healthReason: 'internal_event_authority_lost', healthDetail: 'The person …',
    installedBy: { userId: MANAGER, authorized: false },
  }))
  assert.match(text(stopped), /Stopped: The person who set this up no longer manages what it listens to\./)
  assert.match(stopped, />Turn back on</)
  const gone = render(juno({ state: 'stopped', healthReason: 'internal_event_scope_gone' }))
  assert.match(text(gone), /Stopped: What this listened to was disconnected or removed\./)
})

test('a live agent whose installer lost the channel warns before its next wake stops it', async () => {
  await i18n.changeLanguage('en-GB')
  const words = text(render(juno({ installedBy: { userId: MANAGER, authorized: false } })))
  assert.match(words, /the person who chose it no longer manages this channel/)
})

test('no agent yet: the chooser alone, suggesting by default; no candidate says where to make one', async () => {
  await i18n.changeLanguage('en-GB')
  const empty = render(null)
  assert.match(text(empty), /No agent answers this channel yet\./)
  assert.match(empty, /<option value="suggest" selected="">Suggests replies for approval<\/option>/)
  assert.doesNotMatch(empty, /Open agent activity/, 'no room before the first agent')
  const none = render(null, [])
  assert.match(text(none), /No other agents are available\./)
  assert.match(none, /href="\/admin\/agents\/new"/)
})

test('the section reads in the viewer\'s language', async () => {
  await i18n.changeLanguage('cs')
  const words = text(render(juno({ mode: 'suggest' })))
  assert.match(words, /Odpovídající agent/)
  assert.match(words, /Navrhuje odpovědi ke schválení/)
  await i18n.changeLanguage('en-GB')
})
