import assert from 'node:assert/strict'
import test from 'node:test'
import { draftNeedsToolCatalog } from '../src/components/features/agents/designer/save-readiness.js'

import {
  webAccessState,
  webAccessTools,
  withWebAccess,
} from '../src/components/features/agents/setup/web-access.js'
import {
  buildToolPolicy,
  combineToolCatalogQueries,
  ordinaryToolOptions,
  type DesignerToolGroup,
  type DesignerToolOption,
} from '../src/facades/designer/tool-catalog.js'

/**
 * Simple setup's "Does it need the web?" as tool policy
 * (docs/plans/2026-10-05-agent-setup-modes.md, decision 8): the `web`
 * category's ordinary builtins, and nothing a person granted on purpose.
 */

const option = (key: string, overrides: Partial<DesignerToolOption> = {}): DesignerToolOption => ({
  allowMode: false,
  defaultEnabled: true,
  description: key,
  group: 'Web',
  key,
  kind: 'builtin',
  label: key,
  ...overrides,
})

const search = option('web_search')
const fetchPage = option('web_fetch')
const http = option('http_fetch')
// Deep research sits in the category but needs an explicit grant.
const deepResearch = option('deep_water_run_update', { allowMode: true, defaultEnabled: false, protectedExplicit: true })
// A connector row filed under the web category, off until granted.
const connector = option('7c2a0f3e-0000-4000-8000-000000000001', { allowMode: true, defaultEnabled: false, kind: 'mcp' })
// A row this viewer may see but not switch.
const lockedRow = option('web_locked', { locked: true })

test('a restored draft waits only for tool choices missing from an incomplete read', () => {
  const choices = { web_search: false, [connector.key]: true }
  const partial = { complete: false, options: [search] }
  assert.equal(draftNeedsToolCatalog(partial, {}), false)
  assert.equal(draftNeedsToolCatalog(partial, { web_search: false }), false)
  assert.equal(draftNeedsToolCatalog(partial, choices), true)
  assert.equal(draftNeedsToolCatalog({ complete: false, options: [] }, { web_search: false }), true)
  assert.equal(draftNeedsToolCatalog({ ...partial, complete: true }, choices), false, 'a retired connector')
  assert.deepEqual(buildToolPolicy([search, connector], choices), choices)
})

test('Retry reads only failed catalogues, including inside the combined Access picker', () => {
  const reads: string[] = []
  const source = (name: string, isError: boolean) =>
    ({ isError, isLoading: false, refetch: () => reads.push(name) })
  const catalog = combineToolCatalogQueries(source('built-ins', true), source('registry', false))
  combineToolCatalogQueries(catalog, source('disabled CRM', false)).refetch()
  assert.deepEqual(reads, ['built-ins'])
})

const groups: DesignerToolGroup[] = [
  { name: 'Knowledge', tools: [option('kb_search', { group: 'Knowledge' })], translationKey: 'knowledge' },
  {
    name: 'Web',
    tools: [search, fetchPage, deepResearch, http, connector, lockedRow],
    translationKey: 'web',
  },
]

test('the switch stands for the web category\'s ordinary builtins only', () => {
  assert.deepEqual(webAccessTools(groups).map((tool) => tool.key), ['web_search', 'web_fetch', 'http_fetch'])
})

test('a catalogue with no web category has no web question', () => {
  assert.deepEqual(webAccessTools([groups[0]!]), [])
  assert.deepEqual(webAccessTools([]), [])
  // The category is found by its key, never by a translated name.
  assert.deepEqual(webAccessTools([{ name: 'Web', tools: [search], translationKey: 'research' }]), [])
})

const tools = [search, fetchPage, http]

test('on when every web tool is, off when none is, mixed in between', () => {
  // Deny-mode keys are on unless the policy says false.
  assert.equal(webAccessState(tools, {}), true)
  assert.equal(webAccessState(tools, { http_fetch: true, web_fetch: true, web_search: true }), true)
  assert.equal(webAccessState(tools, { http_fetch: false, web_fetch: false, web_search: false }), false)
  assert.equal(webAccessState(tools, { web_fetch: false }), 'mixed')
  assert.equal(webAccessState(tools, { http_fetch: false, web_search: false }), 'mixed')
  // Other tools never move the answer.
  assert.equal(webAccessState(tools, { kb_search: false }), true)
})

test('with no web tools at all the switch reads off', () => {
  assert.equal(webAccessState([], {}), false)
})

test('a tool that defaults off counts as off until the policy turns it on', () => {
  const offByDefault = [search, option('web_extra', { defaultEnabled: false })]
  assert.equal(webAccessState(offByDefault, {}), 'mixed')
  assert.equal(webAccessState(offByDefault, { web_extra: true }), true)
})

test('switching moves every web tool and touches nothing else', () => {
  const state = { deep_water_run_update: true, kb_search: false, web_fetch: false }
  assert.deepEqual(withWebAccess(tools, state, false), {
    deep_water_run_update: true,
    http_fetch: false,
    kb_search: false,
    web_fetch: false,
    web_search: false,
  })
  assert.deepEqual(withWebAccess(tools, state, true), {
    deep_water_run_update: true,
    http_fetch: true,
    kb_search: false,
    web_fetch: true,
    web_search: true,
  })
  // The state it was given is left as it was.
  assert.deepEqual(state, { deep_water_run_update: true, kb_search: false, web_fetch: false })
})

test('web off is written as false on each web key, and web on writes none of them', () => {
  const catalogue = [...tools, option('kb_search')]
  const off = buildToolPolicy(catalogue, withWebAccess(tools, {}, false))
  assert.deepEqual(off, { http_fetch: false, web_fetch: false, web_search: false })
  const on = buildToolPolicy(catalogue, withWebAccess(tools, { web_fetch: false }, true))
  assert.deepEqual(on, {})
})

test('the generic agent write carries ordinary keys and DeepCRM\'s standard rows only', () => {
  const standard = option('crm_standard', {
    allowMode: true,
    deepCrm: { access: 'standard', enabled: true, instanceId: 'i', stale: false, teamId: 't' },
    kind: 'mcp',
  })
  const explicitCrm = option('crm_explicit', {
    allowMode: true,
    deepCrm: { access: 'explicit', enabled: false, instanceId: 'i', stale: false, teamId: 't' },
    kind: 'mcp',
  })
  const ordinary = ordinaryToolOptions([search, deepResearch, connector], [standard, explicitCrm])
  assert.deepEqual(ordinary.map((tool) => tool.key), ['web_search', connector.key, 'crm_standard'])

  // So a web change built over it never names a protected key, however the state reads.
  const stored = { crm_standard: true, deep_water_run_update: true }
  const policy = buildToolPolicy(ordinary, withWebAccess([search], stored, false))
  assert.deepEqual(policy, { crm_standard: true, web_search: false })
  assert.equal('deep_water_run_update' in policy, false)
})

test('nothing ordinary is left out and nothing is invented', () => {
  assert.deepEqual(ordinaryToolOptions([], []), [])
  assert.deepEqual(ordinaryToolOptions([search, fetchPage], []).map((tool) => tool.key), ['web_search', 'web_fetch'])
})
