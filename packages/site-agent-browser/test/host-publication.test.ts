import assert from 'node:assert/strict'
import test from 'node:test'
import { publishSiteAgentHost } from '../src/host-publication.js'
import type { SiteAgentHostHandle } from '../src/host.js'

test('product and drop-in publication keep one document owner and retire only their own bridge', () => {
  const view = {} as Window
  const document = { defaultView: view } as Document
  const first = { mcp: { describe: () => ({ protocol: 'nessie-site-page-v1' }) } } as SiteAgentHostHandle
  const second = {} as SiteAgentHostHandle
  const retire = publishSiteAgentHost(document, first)
  assert.equal(view.NessieSiteAgent, first)
  const refused = publishSiteAgentHost(document, second)
  assert.equal(view.NessieSiteAgent, first)
  refused()
  assert.equal(view.NessieSiteAgent, first)
  retire()
  assert.equal(view.NessieSiteAgent, undefined)
  const retireSecond = publishSiteAgentHost(document, second)
  retire()
  assert.equal(view.NessieSiteAgent, second)
  retireSecond()
  assert.equal(view.NessieSiteAgent, undefined)
})
