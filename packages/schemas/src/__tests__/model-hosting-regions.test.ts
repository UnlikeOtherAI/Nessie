import assert from 'node:assert/strict'
import test from 'node:test'

import {
  allowedHostingRegions,
  hostingRegionOf,
  intersectHostingRegions,
  isHostingRegionAllowed,
  ModelHostingRegionsSettingValueSchema,
} from '../model-hosting-regions.js'

test('a Ledger service is placed by its host, with suffixed ids finding their host', () => {
  assert.equal(hostingRegionOf('openai'), 'us')
  // A region-locked service stands in the region it promises, not its company's home.
  assert.equal(hostingRegionOf('openai-eu'), 'eu')
  assert.equal(hostingRegionOf('bedrock-eu'), 'eu')
  assert.equal(hostingRegionOf('anthropic-us'), 'us')
  assert.equal(hostingRegionOf('openai-europe'), 'us')
  assert.equal(hostingRegionOf('ledger-openai'), 'us')
  assert.equal(hostingRegionOf('Anthropic'), 'us')
  assert.equal(hostingRegionOf('openrouter'), 'us')
  assert.equal(hostingRegionOf('mistral'), 'eu')
  assert.equal(hostingRegionOf('deepseek'), 'cn')
  assert.equal(hostingRegionOf('moonshot/kimi-k2'), 'cn')
  assert.equal(hostingRegionOf('qwen'), 'cn')
  // A host Nessie does not know has no region, and so is never switched off by the rule.
  assert.equal(hostingRegionOf('local/ollama'), null)
  assert.equal(hostingRegionOf('azure'), null)
  assert.equal(hostingRegionOf(''), null)
  assert.equal(hostingRegionOf(undefined), null)
})

test('the setting is a list of at most the three regions, each once; anything else means all three', () => {
  assert.equal(ModelHostingRegionsSettingValueSchema.safeParse(['eu', 'us']).success, true)
  assert.equal(ModelHostingRegionsSettingValueSchema.safeParse([]).success, true)
  assert.equal(ModelHostingRegionsSettingValueSchema.safeParse(['eu', 'eu']).success, false)
  assert.equal(ModelHostingRegionsSettingValueSchema.safeParse(['mars']).success, false)
  assert.deepEqual([...allowedHostingRegions(null)].sort(), ['cn', 'eu', 'us'])
  assert.deepEqual([...allowedHostingRegions('nonsense')].sort(), ['cn', 'eu', 'us'])
  assert.deepEqual([...allowedHostingRegions(['eu'])], ['eu'])
})

test('a team narrows the organisation’s regions and never widens them', () => {
  const narrowed = intersectHostingRegions(new Set(['eu', 'us']), new Set(['us', 'cn']))
  assert.deepEqual([...narrowed], ['us'])
})

test('a host in a region that is off is not allowed; an unknown host always is', () => {
  const allowed = new Set(['eu', 'us'] as const)
  assert.equal(isHostingRegionAllowed(allowed, 'mistral'), true)
  assert.equal(isHostingRegionAllowed(allowed, 'deepseek'), false)
  assert.equal(isHostingRegionAllowed(allowed, 'local/ollama'), true)
  assert.equal(isHostingRegionAllowed(new Set(), 'openai'), false)
})
