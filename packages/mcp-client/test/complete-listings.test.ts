import assert from 'node:assert/strict'
import test from 'node:test'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { boundedResourceTemplates, completeMcpMetadata } from '../src/listings.js'

const tool = (name: string) => ({ name, description: `${name} instructions`, inputSchema: { type: 'object' } })
const fixture = (overrides: Record<string, unknown> = {}) => {
  const calls: unknown[] = []
  const client = {
    getServerCapabilities: () => ({ tools: {}, resources: {}, prompts: {} }),
    listTools: async (input?: { cursor: string }) => {
      calls.push(['tools', input?.cursor])
      return input?.cursor ? { tools: [tool('second')], total: 2 } : { tools: [tool('first')], nextCursor: 'second', total: 2 }
    },
    listResources: async () => { calls.push(['resources']); return { resources: [{ uri: 'https://example.test/read',
      description: 'Read reference metadata' }] } },
    listResourceTemplates: async () => { calls.push(['templates']); return { resourceTemplates: [{
      uriTemplate: 'https://example.test/{record}', description: 'A record reference' }] } },
    listPrompts: async () => { calls.push(['prompts']); return { prompts: [] } },
    readResource: () => { throw new Error('Resource content must not be read') },
    getPrompt: () => { throw new Error('Prompts must not be invoked') },
    ...overrides,
  } as unknown as Client
  return { client, calls }
}
const request: Parameters<typeof completeMcpMetadata>[1] = (_operation, send, timeout) =>
  send(new AbortController().signal, timeout)

test('explicit discovery covers every page, nested schemas and resource templates without private reads', async () => {
  const { client, calls } = fixture()
  const result = await completeMcpMetadata(client, request)
  assert.equal(result.complete, true)
  assert.deepEqual(result.tools.map((item) => item.name), ['first', 'second'])
  assert.equal(result.resources.length, 1)
  assert.equal(result.resourceTemplates.length, 1)
  assert.equal(result.prompts.length, 0)
  assert.deepEqual(calls, [['tools', undefined], ['tools', 'second'], ['resources'], ['templates'], ['prompts']])
})

test('incomplete pages, repeated cursors, duplicate identities and inconsistent counts fail closed', async () => {
  for (const listTools of [
    async (input?: { cursor: string }) => ({ tools: [tool(input?.cursor ? 'second' : 'first')], nextCursor: 'again' }),
    async (input?: { cursor: string }) => input?.cursor
      ? { tools: [tool('first')] } : { tools: [tool('first')], nextCursor: 'again' },
    async () => ({ tools: [tool('first')], total: 3 }),
    async () => ({ tools: null }),
    async () => ({ tools: [tool('first')], nextCursor: 2 }),
    async () => { throw new Error('Provider unavailable') },
  ]) {
    const result = await completeMcpMetadata(fixture({ listTools }).client, request)
    assert.equal(result.complete, false)
    assert.ok(result.error)
  }
})

test('page, byte and entry budgets and missing templates cannot claim complete coverage', async () => {
  for (const budget of [{ maxPages: 1 }, { maxBytes: 10 }, { maxEntries: 1 }, { timeoutMs: 0 }]) {
    assert.equal((await completeMcpMetadata(fixture().client, request, budget)).complete, false)
  }
  const result = await completeMcpMetadata(fixture({ listResourceTemplates: async () => {
    throw new Error('Templates unavailable')
  } }).client, request)
  assert.equal(result.complete, false)
})

test('unadvertised resource and prompt collections never trigger unsupported requests', async () => {
  const { client, calls } = fixture({ getServerCapabilities: () => ({ tools: {} }) })
  const result = await completeMcpMetadata(client, request)
  assert.equal(result.complete, true)
  assert.deepEqual(calls, [['tools', undefined], ['tools', 'second']])
})

test('ordinary template refresh follows every bounded page without fetching other metadata or private content', async () => {
  const pages: unknown[] = []
  const { client, calls } = fixture({ listResourceTemplates: async (input?: { cursor: string }) => {
    pages.push(input?.cursor)
    return input?.cursor ? { resourceTemplates: [{ uriTemplate: 'https://example.test/{second}',
      description: 'Second instructions' }] } : { resourceTemplates: [{ uriTemplate: 'https://example.test/{first}',
      description: 'First instructions' }], nextCursor: 'second' }
  } })
  assert.equal((await boundedResourceTemplates(client, request)).length, 2)
  assert.deepEqual(pages, [undefined, 'second'])
  assert.deepEqual(calls, [], 'tools, resources and prompts are outside this ordinary template refresh')
  await assert.rejects(boundedResourceTemplates(client, request, { maxPages: 1 }), /budget/)
})

test('operational discovery consumes every tools page without reading other collections', async () => {
  const { client, calls } = fixture()
  const result = await completeMcpMetadata(client, request, { toolsOnly: true })
  assert.equal(result.complete, true)
  assert.deepEqual(result.tools.map(tool => tool.name), ['first', 'second'])
  assert.deepEqual(calls, [['tools', undefined], ['tools', 'second']])
})

test('operational discovery refuses page exhaustion and a failure after its first page', async () => {
  const budget = await completeMcpMetadata(fixture().client, request, { toolsOnly: true, maxPages: 1 })
  assert.equal(budget.complete, false)
  const { client } = fixture({ listTools: async (input?: { cursor: string }) => {
    if (input?.cursor) throw new Error('Second page unavailable')
    return { tools: [tool('first')], nextCursor: 'second' }
  } })
  const failed = await completeMcpMetadata(client, request, { toolsOnly: true })
  assert.equal(failed.complete, false)
  assert.deepEqual(failed.tools, [], 'partial pages cannot be mistaken for a complete snapshot')
})
