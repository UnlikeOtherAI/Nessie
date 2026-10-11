import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createPlaywrightBrowserMcp } from '../src/playwright-browser-mcp.js'

test('the packaged official catalog uses pinned target fields and exact document fences', async () => {
  const adapter = await createPlaywrightBrowserMcp({ handle: 'catalog', label: 'Catalog', mode: 'cdp',
    engine: 'chromium', endpoint: 'http://localhost:9', localExtraction: false }, '/unused')
  const client = new Client({ name: 'catalog-regression', version: '1' })
  try {
    const [a, b] = InMemoryTransport.createLinkedPair()
    await adapter.server.connect(b); await client.connect(a)
    const tools = (await client.listTools()).tools
    const schema = (name: string) => tools.find(tool => tool.name === name)!.inputSchema
    assert.ok(schema('browser_click').properties?.target)
    assert.ok(schema('browser_drag').properties?.startTarget)
    assert.ok(schema('browser_drag').properties?.endTarget)
    const fields = schema('browser_fill_form').properties?.fields as { items: { properties: Record<string, unknown> } }
    assert.ok(fields.items.properties.target)
    assert.deepEqual((schema('browser_tabs').properties?.action as { enum: string[] }).enum, ['list', 'new'])
    assert.ok(schema('browser_click').required?.includes('tabId'))
    assert.ok(schema('browser_click').required?.includes('tabVersion'))
    assert.equal(schema('browser_take_screenshot').properties?.filename, undefined)
    assert.equal(tools.some(tool => tool.name === 'browser_evaluate'), false)
    const denied = await client.callTool({ name: 'browser_tabs', arguments: { action: 'list' } })
    assert.equal(denied.isError, true, 'catalog reads never authorize browser access')
  } finally { await client.close(); await adapter.close() }
})
