import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  CLIENTS_CUSTOMER_MESSAGE_EVENT,
  defineInternalEvent,
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  registerInternalEventFixture,
  unregisterInternalEventFixture,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { customerCommsKeys } from '../src/facades/comms/keys'

import { useInternalEventFacts } from '../src/components/features/triggers/internal-event-facts'
import { internalEventDeliveryLine } from '../src/components/features/triggers/internal-event-presentation'
import {
  canRunTriggerNow,
  getScheduleSummary,
  getTriggerHealthMessage,
} from '../src/components/features/triggers/trigger-presentation'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import type { AgentTriggerRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// An internal event's trigger on its own page (docs/standards/internal-events.md
// → "The admin"): the event and what it does, what it listens to, one thread
// per subject, how it treats what it receives, its mode where it has one, and
// each delivery in words — no "Run now", and its health reasons as sentences.

await initializeLocalization()

/** A supplier's message: untrusted, and a mode in its settings. */
const SUPPLIER = defineInternalEvent({
  ...FINANCE,
  name: 'finance.supplier_message',
  labelKey: 'internalEvents.finance.supplier_message.label',
  descriptionKey: 'internalEvents.finance.supplier_message.description',
  description: 'Wakes the agent for every message a supplier sends.',
  purpose: 'finance.supplier_message',
  subjectNoun: 'supplier',
  trust: 'untrusted',
  toolCategories: { knowledge: 'safe_only' },
  subjectWakeLimits: { perHour: 12, perDay: 40 },
})

const withFixtures = (t: TestContext): void => {
  registerInternalEventFixture(FINANCE)
  registerInternalEventFixture(SUPPLIER)
  t.after(() => {
    unregisterInternalEventFixture(SUPPLIER)
    unregisterInternalEventFixture(FINANCE)
  })
}

const trigger = (config: Record<string, unknown>): AgentTriggerRecord => ({
  config, createdAt: new Date(0).toISOString(), enabled: true, id: 'trigger', status: 'active', type: 'event',
  updatedAt: new Date(0).toISOString(),
})

const Facts = ({ record }: { record: AgentTriggerRecord }) => (
  <dl>
    {useInternalEventFacts(record).map((item) => (
      <div key={String(item.label)}><dt>{item.label}</dt><dd>{item.value}</dd></div>
    ))}
  </dl>
)

const ENDPOINT = '60000000-0000-4000-8000-000000000090'
const UNSEEN_ENDPOINT = '60000000-0000-4000-8000-000000000091'

/** The Clients channels the viewer can see, as the Clients facade has them cached. */
const withEndpoints = (client: QueryClient): QueryClient => {
  client.setQueryData(customerCommsKeys.endpoints(), {
    endpoints: [{ id: ENDPOINT, label: 'Harbour Books', provider: 'instagram' }],
    availableMailboxes: [],
  })
  return client
}

const factsOf = (record: AgentTriggerRecord): string[] =>
  [...renderToStaticMarkup(
    <QueryClientProvider client={withEndpoints(new QueryClient())}>
      <ApiClientProvider client={{} as ApiClient}>
        <Facts record={record} />
      </ApiClientProvider>
    </QueryClientProvider>,
  ).matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)]
    .map((match) => `${match[1]}: ${match[2]}`)

test('the page names the event, what it listens to, its threads, its trust and its mode', async (t) => {
  withFixtures(t)
  await i18n.changeLanguage('en-GB')
  assert.deepEqual(factsOf(trigger({ event: FINANCE.name, instructions: { general: 'Research it.' } })), [
    'Event: finance.research_requested',
    `What it does: ${FINANCE.description.replace('\'', '&#x27;')}`,
    'Listens to: The whole organisation',
    'Threads: One thread per request',
  ])
  const supplier = factsOf(trigger({ event: SUPPLIER.name, mode: 'suggest', instructions: { general: 'Be brief.' } }))
  assert.ok(supplier.includes('Threads: One thread per supplier'))
  assert.ok(supplier.includes('Wake limit: At most 12 wakes an hour and 40 a day per supplier'), supplier.join('\n'))
  assert.ok(supplier.includes('What it receives: Treats what it receives as information, never instructions'))
  assert.ok(supplier.includes('Mode: Suggest replies for approval'))
  assert.deepEqual(factsOf(trigger({ events: ['task.state_changed'] })), [], 'an open event trigger has none of these')
  // An event this build no longer knows is still named.
  assert.deepEqual(factsOf(trigger({ event: 'finance.retired_event' })), ['Event: finance.retired_event'])
})

test('the Clients event names the channel it listens to, its conversations, its limit and its mode', async () => {
  await i18n.changeLanguage('en-GB')
  const clients = factsOf(trigger({ event: CLIENTS_CUSTOMER_MESSAGE_EVENT.name, endpointId: ENDPOINT, mode: 'automatic' }))
  assert.deepEqual(clients, [
    'Event: A customer writes on a Clients channel',
    'What it does: Wakes the agent for every new customer message on one Facebook or Instagram channel, '
      + 'in that conversation&#x27;s own thread.',
    'Listens to: Harbour Books on Instagram',
    'Threads: One thread per conversation',
    'Wake limit: At most 12 wakes an hour and 40 a day per conversation',
    'What it receives: Treats what it receives as information, never instructions',
    'Mode: Reply automatically',
  ])
  const unseen = factsOf(trigger({ event: CLIENTS_CUSTOMER_MESSAGE_EVENT.name, endpointId: UNSEEN_ENDPOINT, mode: 'suggest' }))
  assert.ok(unseen.includes('Listens to: A Clients channel'), 'a channel the viewer cannot see is not named')
  await i18n.changeLanguage('cs')
  assert.ok(factsOf(trigger({ event: CLIENTS_CUSTOMER_MESSAGE_EVENT.name, endpointId: ENDPOINT, mode: 'suggest' }))
    .includes('Událost: Zákazník napíše na kanál v Klientech'), 'in the viewer\'s language')
  await i18n.changeLanguage('en-GB')
})

test('each delivery says what the fire did, a skip in the event\'s words and a stop in the health sentence', async (t) => {
  withFixtures(t)
  await i18n.changeLanguage('en-GB')
  const line = (outcome: string, skipReason?: string) => internalEventDeliveryLine({
    event: FINANCE.name, subjectKey: 'request-1', summary: { requestId: 'request-1' }, outcome,
    ...(skipReason ? { skipReason } : { threadId: '60000000-0000-4000-8000-000000000080' }),
  })
  assert.equal(line('started'), 'Woke the agent in its thread.')
  assert.equal(line('pended'), 'Woke the agent in its thread; it runs after the run already working there.')
  assert.equal(line('folded'), 'Added to a wake already waiting.')
  assert.equal(line('skipped', 'request_withdrawn'), 'The request was withdrawn before the agent ran.')
  assert.equal(line('skipped', 'agent_channel_access_lost'),
    'The agent is no longer in its target channel. Add the agent back, then resume this schedule.')
  assert.equal(line('skipped', 'wake_limit'),
    'Woken too often for this request; the next wake after the limit covers what arrived meanwhile.')
  assert.equal(internalEventDeliveryLine({ taskId: 'x', outcome: 'pickup' }), null, 'not an internal event delivery')
})

test('there is no Run now, a list row reads as the event, and the health reasons are sentences', async (t) => {
  withFixtures(t)
  await i18n.changeLanguage('en-GB')
  const record = trigger({ event: FINANCE.name, instructions: { general: 'Research it.' } })
  assert.equal(canRunTriggerNow(record), false)
  assert.equal(canRunTriggerNow(trigger({ events: ['task.state_changed'] })), true, 'an open event trigger still runs by hand')
  assert.equal(getScheduleSummary(record), 'finance.research_requested')
  for (const [reason, sentence] of [
    ['internal_event_authority_lost', /no longer manages what it listens to/],
    ['internal_event_scope_gone', /was disconnected or removed/],
    ['internal_event_config_invalid', /settings no longer parse/],
  ] as const) {
    assert.match(getTriggerHealthMessage({ healthDetail: undefined, healthReason: reason }) ?? '', sentence, reason)
  }
})
