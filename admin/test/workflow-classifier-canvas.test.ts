import assert from 'node:assert/strict'
import test from 'node:test'
import { WorkflowClassifierConfigSchema } from '@nessie/schemas'

import { buildWorkflowPreviewGraph } from '../src/components/features/workflows/WorkflowTemplatePreviewCanvas'
import type { WorkflowTemplateRecord } from '../src/lib/api-client'
import {
  analyzeWorkflowCanvasStructure,
  getWorkflowUpstreamNodes,
} from '../src/lib/workflow-designer/canvas-structure'
import {
  addClassifierBand,
  buildClassifierPreset,
  classifierConfigProblems,
  nextOutcomeId,
  nextOutcomeName,
  pruneClassifierConnections,
  removeClassifierBand,
  switchClassifierKindPatch,
} from '../src/lib/workflow-designer/classifier'
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
} from '../src/lib/workflow-designer/constants'
import {
  getNodeHeight,
  getNodeOutputAnchor,
  getWorkflowConnectionLayouts,
  isInvalidWorkflowConnection,
} from '../src/lib/workflow-designer/geometry'
import {
  buildWorkflowGraph,
  WorkflowCanvasStructureError,
} from '../src/lib/workflow-designer/graph-serialization'
import { parseWorkflowTemplate } from '../src/lib/workflow-designer/template-parsing'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
} from '../src/lib/workflow-designer/types'
import { getNodesBounds, IDENTITY_VIEWPORT, panToShowNode } from '../src/lib/workflow-designer/viewport'

// The classifier is the one node that forks. These tests hold the canvas to
// what the runner executes: one connection per outcome, a tree written
// depth-first, and paths read from the steps rather than from saved layout.

const triage = {
  kind: 'choice',
  instructions: 'Co tahle žádost potřebuje? Count slang and mispelled requests too.',
  options: [
    { id: 'complex', label: 'Complex model', description: 'Needs careful reasoning.' },
    { id: 'research', label: 'More research', description: 'Facts are missing.' },
    { id: 'nothing', label: 'Nothing' },
  ],
  stopOutcomes: ['nothing'],
}

const tool = (id: string, extra: Partial<WorkflowCanvasNode> = {}): WorkflowCanvasNode => ({
  config: { toolName: 'state_get' }, id, label: id, sourceId: 'state_get', type: 'tool', x: 0, y: 0, ...extra,
})

const classifier = (id: string, config: Record<string, unknown> = triage): WorkflowCanvasNode => ({
  config, id, label: id, sourceId: 'classify', type: 'classifier', x: 0, y: 0,
})

const edge = (fromNodeId: string, toNodeId: string, fromPort?: string): WorkflowConnection => ({
  fromNodeId, ...(fromPort ? { fromPort } : {}), id: `${fromNodeId}:${fromPort ?? ''}->${toNodeId}`, toNodeId,
})

const template = (graph: WorkflowTemplateRecord['graph']): WorkflowTemplateRecord => ({
  bindingSchema: {},
  createdAt: '2026-10-06T09:00:00.000Z',
  createdByActorId: 'agent',
  createdByActorType: 'agent',
  graph,
  id: '123e4567-e89b-12d3-a456-426614174000',
  name: 'Triage',
  organizationId: '123e4567-e89b-12d3-a456-426614174001',
  requiredEnvironmentTemplateIds: [],
  triggers: {},
  updatedAt: '2026-10-06T09:00:00.000Z',
  variableSchema: {},
  version: 1,
})

test('a classifier card has one connector per outcome that continues', () => {
  const node = classifier('c')
  // Two outcomes continue, one stops: the card is taller than a plain one by
  // its rows, and each connector has its own height on the edge.
  assert.ok(getNodeHeight(node) > CANVAS_NODE_HEIGHT)
  assert.equal(getNodeHeight(tool('t')), CANVAS_NODE_HEIGHT)
  const complex = getNodeOutputAnchor(node, 'complex')
  const research = getNodeOutputAnchor(node, 'research')
  assert.equal(complex.x, CANVAS_NODE_WIDTH)
  assert.ok(research.y > complex.y)
  assert.ok(research.y < getNodeHeight(node))

  // A gate — yes continues, no stops — is a card with a single connector.
  const gate = classifier('g', buildClassifierPreset('yes_no'))
  assert.ok(getNodeHeight(gate) < getNodeHeight(node))

  const layouts = getWorkflowConnectionLayouts(
    [node, tool('a'), tool('b')],
    [edge('c', 'a', 'complex'), edge('c', 'b', 'research')],
  )
  assert.equal(layouts.length, 2)
  assert.notEqual(layouts[0]?.path, layouts[1]?.path)
})

test('whatever measures the steps counts a classifier at its own height', () => {
  const node = classifier('c')
  const bounds = getNodesBounds([tool('t'), { ...node, x: 400, y: 0 }])!
  assert.equal(bounds.height, getNodeHeight(node))
  // Selecting a tall card near the bottom pans until all of it is in view.
  const size = { height: 200, width: 1200 }
  const panned = panToShowNode(IDENTITY_VIEWPORT, { ...node, x: 400, y: 120 }, size)
  assert.ok(panned.y < 0)
  assert.equal(panToShowNode(IDENTITY_VIEWPORT, { ...tool('t'), x: 400, y: 120 }, size), IDENTITY_VIEWPORT)
})

test('each outcome takes one connection; different outcomes may each take one', () => {
  const connections = [edge('c', 'a', 'complex')]
  assert.equal(
    isInvalidWorkflowConnection({ fromNodeId: 'c', fromPort: 'research', toNodeId: 'b' }, connections),
    false,
  )
  assert.equal(
    isInvalidWorkflowConnection({ fromNodeId: 'c', fromPort: 'complex', toNodeId: 'b' }, connections),
    true,
  )
  // A step still takes one incoming connection, so paths cannot rejoin.
  assert.equal(
    isInvalidWorkflowConnection({ fromNodeId: 'c', fromPort: 'research', toNodeId: 'a' }, connections),
    true,
  )
})

test('the canvas order is the tree walked depth-first, with each step on its outcome', () => {
  const nodes = [tool('b2'), classifier('c'), tool('a1'), tool('start'), tool('b1'), tool('a2')]
  const structure = analyzeWorkflowCanvasStructure(nodes, [
    edge('start', 'c'),
    edge('c', 'b1', 'research'),
    edge('b1', 'b2'),
    edge('c', 'a1', 'complex'),
    edge('a1', 'a2'),
  ])
  assert.equal(structure.kind, 'tree')
  if (structure.kind !== 'tree') return
  // Outcomes are walked in the order the card lists them, not the order drawn.
  assert.deepEqual(structure.orderedNodes.map((node) => node.id), ['start', 'c', 'a1', 'a2', 'b1', 'b2'])
  assert.equal(structure.branchByNodeId.get('start'), undefined)
  assert.equal(structure.branchByNodeId.get('c'), undefined)
  assert.deepEqual(structure.branchByNodeId.get('a2'), { outcome: 'complex', step: 'c' })
  assert.deepEqual(structure.branchByNodeId.get('b1'), { outcome: 'research', step: 'c' })
})

test('a connection from an outcome the classifier no longer has is a structure error', () => {
  const nodes = [classifier('c'), tool('a')]
  assert.equal(analyzeWorkflowCanvasStructure(nodes, [edge('c', 'a', 'gone')]).kind, 'invalid')
  // `nothing` stops, so nothing may hang off it either.
  assert.equal(analyzeWorkflowCanvasStructure(nodes, [edge('c', 'a', 'nothing')]).kind, 'invalid')
  assert.equal(analyzeWorkflowCanvasStructure(nodes, [edge('c', 'a')]).kind, 'invalid')
  assert.throws(() => buildWorkflowGraph(nodes, [edge('c', 'a', 'gone')]), WorkflowCanvasStructureError)
})

test('saving writes the branch of every step and nests a classifier under an outcome', () => {
  const inner = classifier('inner', { kind: 'yes_no', instructions: 'Urgent?', stopOutcomes: ['no'] })
  const graph = buildWorkflowGraph(
    [tool('start'), classifier('c'), tool('deep'), inner, tool('page'), tool('look')],
    [
      edge('start', 'c'),
      edge('c', 'deep', 'complex'),
      edge('deep', 'inner'),
      edge('inner', 'page', 'yes'),
      edge('c', 'look', 'research'),
    ],
  )
  assert.deepEqual(
    graph.steps.map((step) => [step.id, step.type, 'branch' in step ? step.branch : undefined]),
    [
      ['start', 'tool_call', undefined],
      ['c', 'classify', undefined],
      ['deep', 'tool_call', { outcome: 'complex', step: 'c' }],
      ['inner', 'classify', { outcome: 'complex', step: 'c' }],
      ['page', 'tool_call', { outcome: 'yes', step: 'inner' }],
      ['look', 'tool_call', { outcome: 'research', step: 'c' }],
    ],
  )
  // The classifier's configuration is its step input as it stands.
  const classify = graph.steps[1]!
  assert.equal(classify.input?.kind, 'choice')
  assert.equal('type' in (classify.input ?? {}), false)
})

test('an agent-authored tree opens with its paths, and saves back unchanged', () => {
  const steps = [
    { id: 'fetch', input: { toolName: 'web_fetch', url: 'https://example.com' }, title: 'Fetch', type: 'tool_call' },
    { id: 'triage', input: triage, title: 'Triage', type: 'classify' },
    {
      branch: { outcome: 'complex', step: 'triage' },
      id: 'think', input: { toolName: 'state_get' }, title: 'Think', type: 'tool_call',
      when: 'steps.fetch.output.result.ok',
    },
    {
      branch: { outcome: 'complex', step: 'triage' },
      id: 'tell', input: { body: 'Done' }, title: 'Tell', type: 'message_send',
    },
    {
      branch: { outcome: 'research', step: 'triage' },
      id: 'look', input: { toolName: 'web_search' }, title: 'Look', type: 'tool_call',
    },
  ]
  const parsed = parseWorkflowTemplate({ steps }, [])

  // No saved layout anywhere: every connection comes from `branch` and order.
  assert.deepEqual(
    parsed.connections.map((connection) => [connection.fromNodeId, connection.fromPort, connection.toNodeId]),
    [['fetch', undefined, 'triage'], ['triage', 'complex', 'think'], ['triage', 'research', 'look']],
  )
  assert.equal(parsed.nodes.find((node) => node.id === 'triage')?.type, 'classifier')
  // Laid out as a tree: each step right of the one before, each outcome on its own row.
  const at = (id: string) => parsed.nodes.find((node) => node.id === id)!
  assert.ok(at('triage').x > at('fetch').x)
  assert.ok(at('think').x > at('triage').x)
  assert.ok(at('look').y > at('think').y)

  const saved = buildWorkflowGraph(parsed.nodes, parsed.connections, parsed.preservedSteps, parsed.loadedStepOrder)
  assert.deepEqual(saved.steps.map((step) => step.id), ['fetch', 'triage', 'think', 'tell', 'look'])
  // The step the canvas cannot draw keeps its place, its branch and its type.
  assert.deepEqual(saved.steps[3], steps[3])
  assert.deepEqual('branch' in saved.steps[2]! ? saved.steps[2].branch : undefined, { outcome: 'complex', step: 'triage' })
  // A guard the canvas does not edit survives the round trip.
  assert.equal(saved.steps[2]?.when, 'steps.fetch.output.result.ok')
})

test('a step wired into the middle of a loaded workflow runs where it was drawn', () => {
  const parsed = parseWorkflowTemplate({
    steps: [
      { id: 'a', input: { toolName: 'state_get', workflowDesigner: { outgoingNodeIds: ['b'] } }, type: 'tool_call' },
      { id: 'env', input: { templateId: 'tpl-1' }, type: 'environment_launch' },
      { id: 'b', input: { toolName: 'state_put' }, type: 'tool_call' },
    ],
  }, [])
  const nodes = [...parsed.nodes, tool('new')]
  const connections = [edge('a', 'new'), edge('new', 'b')]
  const saved = buildWorkflowGraph(nodes, connections, parsed.preservedSteps, parsed.loadedStepOrder)
  assert.deepEqual(saved.steps.map((step) => step.id), ['a', 'env', 'new', 'b'])
})

test('a step can bind only the steps on its own path', () => {
  const nodes = [tool('start'), classifier('c'), tool('a1'), tool('a2'), tool('b1')]
  const connections = [
    edge('start', 'c'), edge('c', 'a1', 'complex'), edge('a1', 'a2'), edge('c', 'b1', 'research'),
  ]
  assert.deepEqual(getWorkflowUpstreamNodes(nodes, connections, 'a2').map((node) => node.id), ['start', 'c', 'a1'])
  // The other outcome's steps never ran when this one does.
  assert.deepEqual(getWorkflowUpstreamNodes(nodes, connections, 'b1').map((node) => node.id), ['start', 'c'])
  // An unwired loaded graph runs in its saved sequence.
  assert.deepEqual(getWorkflowUpstreamNodes([tool('x'), tool('y')], [], 'y').map((node) => node.id), ['x'])
})

test('a connection goes with the outcome it left', () => {
  const connections = [edge('c', 'a', 'complex'), edge('c', 'b', 'research'), edge('a', 'z')]
  const kept = pruneClassifierConnections([classifier('c'), tool('a'), tool('b'), tool('z')], connections)
  // Nothing changed: the same array comes back, so no render is triggered.
  assert.equal(kept, connections)

  const narrowed = classifier('c', { ...triage, stopOutcomes: ['nothing', 'research'] })
  assert.deepEqual(
    pruneClassifierConnections([narrowed, tool('a'), tool('b'), tool('z')], connections).map((entry) => entry.id),
    ['c:complex->a', 'a:->z'],
  )
})

test('switching the answer type keeps the question and replaces the outcomes', () => {
  const patch = switchClassifierKindPatch('yes_no')
  assert.equal(patch.kind, 'yes_no')
  assert.equal(patch.options, undefined)
  assert.ok('options' in patch)
  assert.deepEqual(patch.stopOutcomes, ['no'])
  assert.equal('instructions' in patch, false)
  assert.equal('source' in patch, false)
})

test('the inspector says what the save would refuse', () => {
  assert.deepEqual(classifierConfigProblems(triage), [])
  assert.deepEqual(classifierConfigProblems({ ...triage, instructions: ' ' }), ['instructions'])
  assert.ok(classifierConfigProblems({
    ...triage, options: [triage.options[0], { ...triage.options[1], label: 'Complex model' }],
  }).includes('duplicateNames'))
  assert.ok(classifierConfigProblems({ ...triage, stopOutcomes: ['complex', 'research', 'nothing'] }).includes('pathOut'))
  assert.ok(classifierConfigProblems({
    kind: 'score', instructions: 'Rate', levels: ['low', ''],
    bands: [{ id: 'a', label: 'A', from: 0 }, { id: 'b', label: 'B', from: 0 }],
  }).includes('bandOrder'))
})

test('new classifier names skip retained and custom names independently of the free path id', () => {
  const kept = [{ id: 'option-2', label: 'Volba 4' }, { id: 'option-3', label: ' Volba 3 ' }]
  const numbered = (index: number) => `Volba ${index}`
  const fresh = { id: nextOutcomeId(kept.map(row => row.id), 'option'), label: nextOutcomeName(kept, numbered) }
  assert.deepEqual(fresh, { id: 'option-1', label: 'Volba 5' })
  assert.equal(nextOutcomeName(kept, index => `範囲${index}`), '範囲3')
  const config = { kind: 'choice', instructions: 'Select a path', options: [...kept, fresh] }
  assert.deepEqual(classifierConfigProblems(config), [])
  WorkflowClassifierConfigSchema.parse(config)
})

test('editing score ranges keeps the first start fixed and all remaining paths intact', () => {
  const bands = [
    { id: 'later', label: 'Later', from: 0 },
    { id: 'today', label: 'Today', from: 40 },
    { id: 'now', label: 'Now', from: 99 },
  ]
  const score = { kind: 'score', instructions: 'Rate urgency', levels: ['Can wait', 'Urgent'], stopOutcomes: ['now'] }
  const remaining = removeClassifierBand(bands, 0)
  assert.deepEqual(remaining, [{ id: 'today', label: 'Today', from: 0 }, bands[2]])
  assert.equal(bands[1]!.from, 40)
  assert.deepEqual(removeClassifierBand(bands, 1), [bands[0], bands[2]])
  assert.deepEqual(removeClassifierBand(bands, 2), bands.slice(0, 2))
  let expanded = remaining
  for (let size = 3; size <= 8; size += 1) {
    expanded = addClassifierBand(expanded, `Band ${size}`)
    assert.equal(expanded.length, size)
    const config = { ...score, bands: expanded }
    assert.deepEqual(classifierConfigProblems(config), [])
    WorkflowClassifierConfigSchema.parse(config)
    assert.deepEqual(expanded.filter(band => !band.id.startsWith('band-')), remaining)
  }
  assert.deepEqual(expanded.map(band => band.from), [0, 50, 75, 87, 93, 96, 98, 99])
  const connections = [edge('c', 'a', 'later'), edge('c', 'b', 'today')]
  const updated = classifier('c', { ...score, bands: expanded })
  assert.deepEqual(pruneClassifierConnections([updated, tool('a'), tool('b')], connections), [connections[1]])
})

test('a preview draws a classifier workflow as the tree it runs', () => {
  const preview = buildWorkflowPreviewGraph(template({
    steps: [
      { id: 'triage', input: triage, title: 'Triage', type: 'classify' },
      { branch: { outcome: 'complex', step: 'triage' }, id: 'tell', input: { body: 'Done' }, type: 'message_send' },
      { branch: { outcome: 'research', step: 'triage' }, id: 'look', input: { toolName: 'web_search' }, type: 'tool_call' },
    ],
  }))
  assert.deepEqual(
    preview.connections.map((connection) => [connection.fromNodeId, connection.fromPort, connection.toNodeId]),
    [['triage', 'complex', 'tell'], ['triage', 'research', 'look']],
  )
  const at = (id: string) => preview.nodes.find((node) => node.id === id)!
  assert.equal(at('triage').type, 'classifier')
  assert.ok(at('tell').x > at('triage').x)
  assert.ok(at('look').y >= at('tell').y + CANVAS_NODE_HEIGHT)
  assert.ok(preview.height >= at('look').y + CANVAS_NODE_HEIGHT)
})
