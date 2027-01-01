import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { planCapabilityWorker } from './capability-worker.js'
import { runCatalogMembers } from './tool-catalog-adapter.js'
import { PRIVATE_SOURCE_GUIDE } from './web-gathering-catalog.js'

const members = (ids: string[], selected?: string[]) => runCatalogMembers({
  builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => ids.includes(tool.id)),
  executorDescriptors: [], mcpToolset: { entries: [] } as never,
  selectedOperationIds: selected ? new Set(selected) : undefined,
})

test('public gathering contains only admitted search and reads, with HTTP and Browser excluded', () => {
  const catalog = members(['web_search', 'web_fetch', 'http_fetch', 'browser_control'])
  const plan = planCapabilityWorker(catalog, { capabilityId: 'web', groupId: 'gathering',
    task: 'Gather the supplied sources.', inputSummary: 'public research' }, 200_000)
  assert('operations' in plan)
  assert.deepEqual(plan.operations.map((operation) => operation.descriptor.toolName), ['web_search', 'web_fetch'])
  assert.match(plan.systemPrompt, /context_view/)
  assert.match(plan.systemPrompt, /nextOffset/)
  assert.doesNotMatch(plan.systemPrompt, /http_fetch|browser_control/)
  const http = planCapabilityWorker(catalog, { capabilityId: 'web', groupId: 'http',
    task: 'Read an API.', inputSummary: 'HTTP request' }, 200_000)
  assert('operations' in http)
  assert.deepEqual(http.operations.map((operation) => operation.descriptor.toolName), ['http_fetch'])
  assert.doesNotMatch(http.systemPrompt, /web_search|web_fetch|present:true/)
})

test('search-only, fetch-only, HTTP-only and removed operations have exact guides and no phantom groups', () => {
  for (const ids of [['web_search'], ['web_fetch'], ['http_fetch'], []]) {
    const catalog = members(['web_search', 'web_fetch', 'http_fetch'], ids)
    const entries = catalog.guides.flatMap((guide) => guide.entries)
    assert.equal(entries.length, ids.length ? 1 : 0)
    for (const missing of ['web_search', 'web_fetch', 'http_fetch'].filter((name) => !ids.includes(name))) {
      assert(!entries.some((entry) => entry.guide.includes(missing)), missing)
    }
    assert.deepEqual(new Set(entries.map((entry) => entry.groupId)),
      new Set(ids.length ? [ids[0] === 'http_fetch' ? 'http' : 'gathering'] : []))
    const plan = planCapabilityWorker(catalog, { capabilityId: 'web', groupId: 'gathering',
      task: 'Inspect a source.', inputSummary: 'gather' }, 200_000)
    assert.equal('operations' in plan, ids.includes('web_search') || ids.includes('web_fetch'))
  }
})

test('the private-source guide line appears only when the run can offer a connection', () => {
  const guide = (ids: string[]) => members(ids).guides.flatMap((entry) => entry.entries)
    .find((entry) => entry.id === 'guide:web:gathering')?.guide ?? ''
  assert.ok(guide(['web_fetch', 'app_search', 'app_connect_request']).includes(PRIVATE_SOURCE_GUIDE))
  assert.ok(!guide(['web_fetch', 'app_search']).includes(PRIVATE_SOURCE_GUIDE))
  assert.ok(!guide(['web_fetch']).includes(PRIVATE_SOURCE_GUIDE))
  // Search alone never fetches, so it has nothing to say about a failed fetch.
  assert.ok(!guide(['web_search', 'app_connect_request']).includes(PRIVATE_SOURCE_GUIDE))
})

test('one public lookup is discoverable without a connected app or other paid tools', () => {
  const name = 'web_youtube_video_comments'
  const catalog = members([name, 'web_google_keywords_ideas'], [name])
  const plan = planCapabilityWorker(catalog, { capabilityId: 'web', groupId: 'gathering',
    task: 'Find questions from viewers.', inputSummary: 'YouTube comments' }, 200_000)
  assert('operations' in plan)
  assert.deepEqual(plan.operations.map(operation => operation.descriptor.toolName), [name])
  assert.match(plan.systemPrompt, /Nessie credits/)
  assert.doesNotMatch(plan.systemPrompt, /web_google_keywords_ideas|treg_lookup|app_connect_request/)
})
