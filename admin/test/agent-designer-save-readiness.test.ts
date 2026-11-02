import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createBlockedReason as translatedCreateBlockedReason,
  type CreateBlockerInput,
} from '../src/components/features/agents/designer/save-readiness.js'
import { catalogText } from './support/localization-assertions.js'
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
