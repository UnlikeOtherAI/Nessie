import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog, type BuiltinToolDefinition } from '../src/index.js'

const CASES = [
  { id: 'clients_list', filters: ['endpointId', 'limit', 'state', 'view', 'assignee', 'lifecycle', 'onlyUnreplied', 'search',
    'since', 'until', 'cursor'], maximum: 100 },
  { id: 'social_comments_list', filters: ['endpointId', 'postId', 'since', 'unanswered', 'limit'], maximum: 50 },
  { id: 'newsletter_campaign_list', filters: ['status', 'q', 'cursor', 'limit'], maximum: 100 },
] as const

const definitionOf = (id: string): BuiltinToolDefinition => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)
  assert.ok(definition, `${id} must be a registered builtin`)
  return definition
}

test('communication lists keep broad reads valid and declare the handlers\' actual count bounds', () => {
  for (const fixture of CASES) {
    const definition = definitionOf(fixture.id)
    assert.equal(definition.safe, true, fixture.id)
    assert.deepEqual(definition.parameters.required ?? [], [], `${fixture.id}: filters stay optional`)
    assert.deepEqual(Object.keys(definition.parameters.properties), fixture.filters)
    assert.deepEqual(definition.parameters.properties['limit'], {
      description: assertDescription(definition.parameters.properties['limit']),
      type: 'integer', minimum: 1, maximum: fixture.maximum,
    })
  }
})

const assertDescription = (property: unknown): string => {
  assert.ok(property && typeof property === 'object' && 'description' in property)
  assert.equal(typeof property.description, 'string')
  return property.description as string
}

test('the model sees explicit target and filter instructions without implied follow-up effects', () => {
  const clients = definitionOf('clients_list')
  assert.match(clients.description, /supplied channel ID belongs in endpointId/)
  assert.match(clients.description, /supplied endpointId unchanged/)
  assert.match(clients.description, /do not then read conversations, reply, text a customer or hand one over/)
  assert.match(assertDescription(clients.parameters.properties['endpointId']), /omit only for all accessible channels/)

  const social = definitionOf('social_comments_list')
  assert.match(social.description, /supplied endpointId or postId unchanged/)
  assert.match(social.description, /neither endpointId nor postId is given/)
  assert.match(social.description, /do not reply, hide or unhide/)
  assert.match(assertDescription(social.parameters.properties['unanswered']), /false or omitted includes answered/)

  const newsletter = definitionOf('newsletter_campaign_list')
  assert.match(newsletter.description, /drafts requires status="draft"/)
  assert.match(newsletter.description, /Omit status only when the request leaves the campaign state open/)
  assert.match(newsletter.description, /do not then read campaign emails or recipients, create or update/)
  assert.match(assertDescription(newsletter.parameters.properties['status']), /omit for all states/)

  for (const fixture of CASES) {
    assert.match(definitionOf(fixture.id).description, /a limit never selects/i, fixture.id)
  }
})

test('catalogue open and load expose the same list contracts and activate only the selected reads', () => {
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter((tool) =>
    ['clients', 'social', 'newsletter'].includes(tool.category))
  const catalog = new ToolCatalog(definitions.map((tool) => ({
    capabilityId: tool.category,
    capabilityLabel: tool.category,
    capabilityBrief: 'Read or manage communications within the current authority.',
    summary: tool.summary,
    descriptor: { toolName: tool.id, description: tool.description, inputSchema: tool.parameters },
  })))

  for (const fixture of CASES) {
    const definition = definitionOf(fixture.id)
    let cursor: number | null = 0
    let guide = ''
    while (cursor !== null) {
      const opened = catalog.execute({ action: 'open', capabilityId: definition.category, cursor })
      assert.equal(opened.success, true)
      const page = JSON.parse(opened.output) as {
        operations: Array<{ id: string; guide: string }>; nextCursor: number | null
      }
      guide += page.operations.filter((operation) => operation.id === fixture.id)
        .map((operation) => operation.guide).join('')
      cursor = page.nextCursor
    }
    assert.equal(guide, definition.description, `${fixture.id}: the guide must retain the scope contract`)
  }
  assert.deepEqual(catalog.snapshot().activeIds, [], 'reading instructions does not activate operations')

  const ids = CASES.map((fixture) => fixture.id)
  assert.equal(catalog.execute({ action: 'load', operationIds: ids }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, [...ids].sort())
  for (const id of ids) {
    const descriptor = catalog.snapshot().descriptors.find((entry) => entry.toolName === id)
    assert.deepEqual(descriptor?.inputSchema, definitionOf(id).parameters)
    assert.equal(descriptor?.description, definitionOf(id).description)
  }
})
