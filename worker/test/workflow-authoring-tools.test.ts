import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

test('agents are offered the complete workflow authoring lifecycle', () => {
  const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((definition) => [definition.id, definition]))

  for (const id of [
    'workflow_create',
    'workflow_update',
    'workflow_install',
    'workflow_list',
    'workflow_trigger_create',
    'workflow_preview',
    'workflow_run',
    'workflow_run_status',
  ]) {
    assert.ok(definitions.has(id), `${id} must be discoverable to an agent`)
  }

  const trigger = definitions.get('workflow_trigger_create')
  const type = trigger?.parameters.properties?.['type'] as { enum?: unknown[] } | undefined
  assert.deepEqual(type?.enum, ['manual', 'scheduled', 'interval', 'webhook', 'event'])
})

test('an agent is told how to write a classifier and the steps on its paths', () => {
  const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((definition) => [definition.id, definition]))

  for (const id of ['workflow_create', 'workflow_update']) {
    const graph = definitions.get(id)?.parameters.properties?.['graph'] as { anyOf: Array<{
      properties: { steps: { items: { properties: Record<string, {
        description?: string
        enum?: string[]
        properties?: Record<string, unknown>
        required?: string[]
      }> } } }
    }> }
    const sequential = graph.anyOf.find(option => option.properties?.steps?.items?.properties?.['branch'])
    assert.ok(sequential, id + ' retains the sequential workflow schema')
    const step = sequential.properties.steps.items.properties

    assert.ok(step['type']?.enum?.includes('classify'), `${id} offers the classify step`)
    // Each answer type and what it needs, in the one place the model reads it.
    for (const term of ['classify', 'choice', 'yes_no', 'score', 'options', 'levels', 'bands', 'stopOutcomes']) {
      assert.ok(step['input']?.description?.includes(term), `${id} input describes ${term}`)
    }
    assert.deepEqual(Object.keys(step['branch']?.properties ?? {}), ['step', 'outcome'])
    assert.deepEqual(step['branch']?.required, ['step', 'outcome'])
  }
})
