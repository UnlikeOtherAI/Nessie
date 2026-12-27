import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createBlockedReason as translatedCreateBlockedReason,
  type CreateBlockerInput,
} from '../src/components/features/agents/designer/save-readiness.js'
import { catalogText } from './support/localization-assertions.js'
import {
  designerReviewTools,
  reviewToolChanges,
  toolSuggestion,
} from '../src/components/features/agents/designer/tool-suggestions.js'
import {
  buildToolPolicy,
  completeToolSelection,
  type DesignerToolOption,
} from '../src/facades/designer/tool-catalog.js'

const createBlockedReason = (input: CreateBlockerInput): string | null =>
  translatedCreateBlockedReason(input, (key) => catalogText('agents', key))

const ordinaryTools: DesignerToolOption[] = [
  {
    allowMode: false,
    defaultEnabled: true,
    description: 'Search public information.',
    group: 'Research',
    key: 'web_search',
    kind: 'builtin',
    label: 'Web search',
  },
  {
    allowMode: true,
    defaultEnabled: false,
    description: 'Create a ticket.',
    group: 'Connected apps',
    key: 'connector-ticket',
    kind: 'mcp',
    label: 'Ticket create',
  },
]

test('a complete form blocks nothing', () => {
  assert.equal(createBlockedReason({ hasModel: true, hasName: true }), null)
})

test('each missing field is named, and both are named together', () => {
  assert.equal(
    createBlockedReason({ hasModel: true, hasName: false }),
    'Add a name to create this agent.',
  )
  assert.equal(
    createBlockedReason({ hasModel: false, hasName: true }),
    'Pick a model to create this agent.',
  )
  assert.equal(
    createBlockedReason({ hasModel: false, hasName: false }),
    'Add a name and pick a model to create this agent.',
  )
})

test('a complete tool selection changes every ordinary tool without serializing protected state', () => {
  const state = { 'connector-ticket': true, protected_browser: true, web_search: true }
  const selected = completeToolSelection(state, ordinaryTools, [])
  assert.deepEqual(selected, {
    'connector-ticket': false,
    protected_browser: true,
    web_search: false,
  })
  assert.deepEqual(buildToolPolicy(ordinaryTools, selected ?? {}), {
    web_search: false,
  })
})

test('an unknown complete selection is rejected without changing any tool state', () => {
  const state = { protected_browser: true, web_search: true }
  assert.equal(completeToolSelection(state, ordinaryTools, ['unknown-tool']), null)
})

test('existing agent review stages the full selection, then a batch, without touching protected or locked rows', () => {
  const web = ordinaryTools[0]!
  const options = designerReviewTools([
    ...ordinaryTools,
    { ...web, key: 'clients_record', locked: true },
    { ...web, key: 'project_creator', protectedExplicit: true },
    { ...web, key: 'adgoes_campaign_update' },
    { ...web, key: 'export', deepCrm: {
      access: 'explicit', enabled: true, instanceId: 'crm', stale: false, teamId: 'team',
    } },
    { ...web, key: 'read', deepCrm: {
      access: 'standard', enabled: true, instanceId: 'crm', stale: false, teamId: 'team',
    } },
  ])
  const current = { project_creator: true, clients_record: true, export: true, adgoes_campaign_update: true }
  const selection = toolSuggestion('set_tool_selection', { toolIds: ['connector-ticket'] }, options)
  assert.ok(selection)
  const staged = reviewToolChanges(options, current, selection)
  assert.deepEqual(staged, { web_search: false, 'connector-ticket': true, read: false })
  const batch = toolSuggestion('batch_toggle_tools', { tools: [
    { toolId: 'connector-ticket', enabled: false }, { toolId: 'read', enabled: true },
  ] }, options)
  assert.deepEqual(reviewToolChanges(options, current, { ...staged, ...batch }), { web_search: false })
  const empty = toolSuggestion('set_tool_selection', { toolIds: [] }, options)
  assert.ok(empty)
  assert.deepEqual(reviewToolChanges(options, current, empty), { web_search: false, read: false })
  assert.equal(toolSuggestion('set_tool_selection', { toolIds: ['web_search', 'project_creator'] }, options), null)
  assert.equal(toolSuggestion('toggle_tool', { toolId: 'export', enabled: true }, options), null)
  assert.equal(toolSuggestion('batch_toggle_tools', { tools: [{ toolId: 'read', enabled: 'false' }] }, options), null)
  assert.deepEqual(reviewToolChanges([web], current, staged), { web_search: false })
  assert.deepEqual(reviewToolChanges(options, { ...current, ...staged }, staged), {})
})
