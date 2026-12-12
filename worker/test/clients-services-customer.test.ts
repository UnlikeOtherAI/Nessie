import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, CLIENTS_TOOL_IDS, TOOL_CATALOG_NAME } from '@nessie/runtime'
import { CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_REQUEST_TOOL_ID, CLIENTS_SERVICES_TOOL_ID } from '@nessie/schemas'

import { renderClientsReplyKickoff, type ClientsKickoffFacts } from '../src/control/clients-reply-kickoff.js'
import { clientsReplyRunHolds, clientsReplyRunRefusal } from '../src/run/execute/clients-reply-setup.js'
import { resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'
import { renderClientsServices } from '../src/run/pa-tools/clients-services-render.js'

/*
 * The customer run's side of customer services (docs/standards/clients-services.md
 * → "The customer run"), without a database: a customer's wake holds the two
 * service tools and nothing new, a website visitor's wake holds them only when
 * its channel offers a service that keys on nobody, the kickoff names the
 * services without their procedure, and `clients_services` prints the exact
 * field names a request uses.
 */

const SERVICE_TOOLS = [CLIENTS_SERVICES_TOOL_ID, CLIENTS_SERVICE_REQUEST_TOOL_ID]
const wake = { actionContext: { purpose: CLIENTS_REPLY_PURPOSE } }

test('a customer\'s wake holds the two service tools, which are Clients tools like the rest', () => {
  for (const id of SERVICE_TOOLS) {
    assert.ok(CLIENTS_TOOL_IDS.includes(id as (typeof CLIENTS_TOOL_IDS)[number]), id)
    assert.equal(BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)?.category, 'clients')
    assert.equal(clientsReplyRunHolds(id), true, id)
    assert.equal(clientsReplyRunRefusal(id, wake), null, id)
  }
  const withheld = resolveWithheldRunToolIds({ isHandoffTurn: false, todosEnabled: true, clientsChannels: true,
    clientsReply: true })
  assert.deepEqual(SERVICE_TOOLS.filter((id) => withheld.has(id)), [])
  // Without a channel the agent is offered neither, as with every Clients tool.
  const noChannel = resolveWithheldRunToolIds({ isHandoffTurn: false, todosEnabled: true, clientsChannels: false })
  assert.deepEqual(SERVICE_TOOLS.filter((id) => noChannel.has(id)), SERVICE_TOOLS)
})

test('a visitor\'s wake holds the service tools only when its channel offers a service that keys on nobody', () => {
  const visitor = (websiteChatServices: boolean) => resolveWithheldRunToolIds({ isHandoffTurn: false,
    todosEnabled: true, clientsChannels: true, clientsReply: true, websiteChat: true, websiteChatServices })
  assert.deepEqual(SERVICE_TOOLS.filter((id) => visitor(false).has(id)), SERVICE_TOOLS)
  assert.deepEqual(SERVICE_TOOLS.filter((id) => visitor(true).has(id)), [])
  const held = BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)
    .filter((id) => id !== TOOL_CATALOG_NAME && !visitor(true).has(id)).sort()
  assert.deepEqual(held, ['clients_handover', 'clients_read', 'clients_record', 'clients_reply', ...SERVICE_TOOLS,
    'kb_list', 'kb_page_read', 'kb_search'].sort())
  for (const id of SERVICE_TOOLS) assert.equal(clientsReplyRunRefusal(id, wake, true), null, id)
  assert.ok(clientsReplyRunRefusal('clients_list', wake, true), 'still nothing else')
})

const facts = (overrides: Partial<ClientsKickoffFacts>): ClientsKickoffFacts => ({
  conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', endpointLabel: 'Harbour Books', provider: 'facebook',
  mode: 'auto', questionChannelConfigured: false, questionAnswerAuthorized: false, ...overrides,
})

test('the kickoff names the services a customer may request, and whether a person approves', () => {
  const services = [{ name: 'Rezervace stolu', approval: 'ask' as const }, { name: '在庫確認', approval: 'automatic' as const }]
  const meta = renderClientsReplyKickoff(facts({ services }))
  assert.ok(meta.includes('Services you may request: "Rezervace stolu" (a person approves each request), "在庫確認".'))
  assert.ok(meta.includes('propose it with clients_service_request'))
  const web = renderClientsReplyKickoff(facts({ provider: 'web', answerFolders: ['Help centre'], services }))
  assert.ok(web.includes('Services you may request:'))
  for (const none of [facts({}), facts({ services: [] })]) {
    assert.ok(!renderClientsReplyKickoff(none).includes('Services'), 'no line when there are none')
  }
})

test('clients_services prints each service with the exact field names a request uses', () => {
  const text = renderClientsServices('Harbour Books on Facebook', [{
    id: '11111111-1111-4111-8111-111111111111', name: 'Book a table', effect: 'act', identity: 'sender',
    approval: 'ask', revision: 3, fields: [
      { name: 'Datum', type: 'date', required: true },
      { name: 'Místo', type: 'enum', options: ['Uvnitř', 'Terasa'], required: false },
      { name: 'Poznámka', type: 'text', maxLength: 40, required: false },
    ],
  }])
  assert.match(text, /^Services on Harbour Books on Facebook \(1\)\./)
  assert.ok(text.includes('serviceId: 11111111-1111-4111-8111-111111111111 · "Book a table" · makes a change · '
    + 'a person approves each request first · acts for this customer\'s own address'))
  assert.ok(text.includes('"Datum" (date as YYYY-MM-DD, required); "Místo" (one of "Uvnitř", "Terasa", optional); '
    + '"Poznámka" (text, at most 40 characters, optional)'))
  assert.equal(renderClientsServices('Harbour Books on Website chat', []),
    'Harbour Books on Website chat offers no services for customers to request.')
})
