import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpToolDescriptor } from '@nessie/mcp-client'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'

import {
  discoverAppCapabilities,
  firstPartyProviderOf,
  firstPartySourceOf,
  firstPartyToolClass,
  firstPartyToolClassFromMetadata,
  firstPartyToolDescriptors,
  mcpToolDescriptorAnnotationsFromMetadata,
  probeFirstPartyConnection,
  projectFirstPartyTools,
} from '../src/index.js'
import { apiAppSource, apiAppTransport } from './api-app-fixtures.js'

/**
 * The `api` provider through the first-party registry: one provider serving
 * every reviewed definition, its operations projected with their effects and
 * the explicit-grant marker, and `write` kept to API apps alone.
 */

const ORG = '00000000-0000-4000-8000-00000000000a'
const MEMBER = '00000000-0000-4000-8000-0000000000c1'

test('an api transport is first-party only when it carries a definition of the slug it names', () => {
  assert.deepEqual(firstPartySourceOf(apiAppTransport('discord')), apiAppSource('discord'))
  assert.equal(firstPartyProviderOf(apiAppTransport('brave-search')), 'api')
  const { app: discord } = apiAppTransport('discord')
  for (const config of [
    { transport: 'first_party', provider: 'api' },
    // A slug alone names nothing: the definition travels on the row the sync wrote.
    { transport: 'first_party', provider: 'api', definition: 'discord' },
    { transport: 'first_party', provider: 'api', definition: 'not-shipped' },
    { transport: 'first_party', provider: 'api', definition: 'brave-search', app: discord },
    { transport: 'first_party', provider: 'api', definition: 'discord', app: { ...discord, operations: [] } },
    { transport: 'first_party', provider: 'xero', definition: 'discord' },
    { transport: 'first_party', provider: 'xero', app: discord },
    { transport: 'first_party', provider: 'api', definition: '../discord' },
  ]) assert.equal(firstPartySourceOf(config), null, JSON.stringify(config).slice(0, 120))
})

type Upsert = { create: Record<string, unknown> & { metadata: Record<string, unknown>; toolId: string } }
const projectionTx = () => {
  const upserts: Upsert[] = []
  const tx = {
    $executeRaw: async () => 0,
    agent: { findFirst: async () => null },
    toolGrant: { findFirst: async () => null, create: async (args: { data: unknown }) => args.data },
    toolRegistryEntry: {
      findMany: async () => [],
      upsert: async (args: Upsert) => {
        upserts.push(args)
        return { id: `row-${upserts.length}`, description: args.create.description,
          inputSchema: args.create.inputSchema, metadata: args.create.metadata, outputSchema: null }
      },
      updateMany: async () => ({ count: 0 }),
    },
  }
  return { tx: tx as unknown as Parameters<typeof projectFirstPartyTools>[0], upserts }
}

for (const [definition, effects] of [
  ['brave-search', { web_search: 'read', news_search: 'read', image_search: 'read' }],
  ['discord', { servers_list: 'read', channels_list: 'read', messages_list: 'read', message_send: 'write' }],
] as const) {
  test(`${definition} projects every operation with its effect and the explicit-grant marker`, async () => {
    const { tx, upserts } = projectionTx()
    await projectFirstPartyTools(tx, { organizationId: ORG, source: apiAppSource(definition),
      instance: { id: 'instance-1', scopeType: 'user', scopeId: MEMBER } })
    const projected = Object.fromEntries(upserts.map((upsert) => {
      const { metadata, toolId } = upsert.create
      const name = toolId.split(':').at(-1) ?? ''
      assert.equal(metadata.requiresExplicitGrant, true, name)
      const stored = firstPartyToolClassFromMetadata(metadata)
      assert.equal(stored?.provider, 'api', name)
      assert.equal(stored?.definition, definition, name)
      assert.equal(mcpToolDescriptorAnnotationsFromMetadata(metadata).readOnlyHint, stored?.effect === 'read', name)
      return [name, stored?.effect]
    }))
    assert.deepEqual(projected, effects)
  })
}

test('an operation\'s schema is advertised closed, from the definition', () => {
  const send = firstPartyToolDescriptors(apiAppSource('discord'))
    .find((tool) => tool.name === 'message_send')
  assert.deepEqual(send?.inputSchema.required, ['channel_id', 'content'])
  assert.equal(send?.inputSchema.additionalProperties, false)
  assert.equal(send?.annotations?.destructiveHint, true)
})

test('write belongs to API apps alone: a hand-written provider refuses it at projection and on the stored row', () => {
  const [read] = firstPartyToolDescriptors({ provider: 'xero' })
  assert.ok(read)
  const write: McpToolDescriptor = { ...read, meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: 'write' } }
  for (const provider of ['xero', 'odoo', 'google-analytics'] as const) {
    assert.throws(() => firstPartyToolClass({ provider }, write), /FIRST_PARTY_TOOL_UNCLASSIFIED/)
    assert.equal(firstPartyToolClassFromMetadata({ firstParty: { provider, effect: 'write' } }), null)
  }
  assert.deepEqual(firstPartyToolClass(apiAppSource('discord'), write),
    { provider: 'api', definition: 'discord', effect: 'write' })
  assert.equal(firstPartyToolClassFromMetadata({ firstParty: { provider: 'api', effect: 'read' } }), null)
  assert.equal(firstPartyToolClassFromMetadata({ firstParty: { provider: 'api', definition: '../x', effect: 'read' } }),
    null)
  // A stored class names its slug only; the row's transport decides whether that slug is served (`admitFirstPartyRow`).
  assert.deepEqual(firstPartyToolClassFromMetadata({ firstParty: { provider: 'api', definition: 'other', effect: 'read' } }),
    { provider: 'api', definition: 'other', effect: 'read' })
})

test('an API app\'s capabilities are its operations, and its probe is the definition\'s check', async () => {
  const discovery = await discoverAppCapabilities(apiAppTransport('discord'),
    { managerFactory: () => { throw new Error('nothing is dialled') } })
  assert.deepEqual([discovery.reachable, discovery.toolCount], [true, 4])
  const unknown = await discoverAppCapabilities({ transport: 'first_party', provider: 'api', definition: 'nope' })
  assert.equal(unknown.reachable, false)

  const urls: string[] = []
  const probe = await probeFirstPartyConnection({
    source: apiAppSource('discord'),
    instance: { credentialRef: 'secret_ref', transportConfig: {} },
    secretResolver: { resolve: async () => 'bot-token' },
    http: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url) => {
      urls.push(url.toString())
      return new Response('[]', { status: 200 })
    } },
  })
  assert.deepEqual([probe.ok, probe.toolCount], [true, 4])
  assert.deepEqual(urls, ['https://discord.com/api/v10/users/@me/guilds?limit=1'])
})
