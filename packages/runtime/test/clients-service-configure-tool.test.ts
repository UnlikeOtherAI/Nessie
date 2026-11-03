import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  CLIENTS_SERVICE_TOOL_DEFINITIONS,
  isEmailAccountTool,
  parseEmailAccountToolArgs,
} from '../src/index.js'

/*
 * `clients_service_configure`, the PA/Designer mirror of the Services section
 * (docs/standards/clients-services.md): a live person's verb, parsed strictly
 * before policy, and never a member of the category a customer's wake holds.
 */

const ENDPOINT = '00000000-0000-4000-8000-000000000001'
const SERVICE = '00000000-0000-4000-8000-000000000002'

const service = {
  name: 'Ověření objednávky',
  procedure: 'Find the order for this sender in the shop admin and report its status.',
  fields: [{ name: '注文番号', type: 'text', maxLength: 40 }],
  capability: { kind: 'team_browser', origins: ['https://shop.example.com'] },
  effect: 'read',
  identity: 'sender',
}

test('the configure tool is a live person\'s PA verb outside the Clients category', () => {
  assert.equal(CLIENTS_SERVICE_TOOL_DEFINITIONS.length, 1)
  const tool = CLIENTS_SERVICE_TOOL_DEFINITIONS[0]!
  assert.equal(tool.id, 'clients_service_configure')
  assert.equal(tool.category, 'channels', 'a customer wake holds every clients-category builtin')
  assert.deepEqual([tool.personalAssistantOnly, tool.requiresLiveRequester, tool.safe], [true, true, false])
  assert.equal(BUILTIN_TOOL_DEFINITIONS.filter((definition) => definition.id === tool.id).length, 1)
  assert.equal(isEmailAccountTool(tool.id), true, 'its arguments are parsed before policy and audit')
})

test('configure arguments are strict, one action per call, with the decided defaults', () => {
  const parse = (args: Record<string, unknown>) => parseEmailAccountToolArgs('clients_service_configure', args)
  assert.deepEqual(parse({}), { action: 'read' }, 'reading lists the channels')
  const saved = parse({ endpointId: ENDPOINT, action: 'save', service }) as { service: Record<string, unknown> }
  assert.equal(saved.service.approval, 'automatic', 'a read service runs at once unless asked otherwise')
  assert.equal((parse({ endpointId: ENDPOINT, action: 'save', service: { ...service, effect: 'act' } }) as {
    service: Record<string, unknown> }).service.approval, 'ask')
  assert.deepEqual(parse({ endpointId: ENDPOINT, action: 'pause', serviceId: SERVICE }),
    { endpointId: ENDPOINT, action: 'pause', serviceId: SERVICE })

  for (const refused of [
    { action: 'save', service },
    { endpointId: ENDPOINT, action: 'save' },
    { endpointId: ENDPOINT, action: 'read', service },
    { endpointId: ENDPOINT, action: 'delete' },
    { endpointId: ENDPOINT, action: 'resume', serviceId: SERVICE, password: 'hunter2' },
    { endpointId: ENDPOINT, action: 'save', service: { ...service, capability: { kind: 'team_browser',
      origins: ['https://*.example.com'] } } },
    { endpointId: ENDPOINT, action: 'save', service: { ...service, fields: [{ name: 'Poznámka', type: 'text',
      maxLength: 201 }] } },
  ]) {
    assert.throws(() => parse(refused), JSON.stringify(refused))
  }
})
