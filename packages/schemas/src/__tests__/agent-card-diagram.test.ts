import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentCardDiagramSchema, AgentCardSpecSchema, PresentedAgentCardBlockSchema } from '../agent-card.js'

const diagram = {
  type: 'diagram',
  nodes: [
    { id: 'purchaser', label: 'Nákupčí', kind: 'agent', status: 'needs_setup', detail: 'Navržený agent; zatím neexistuje.' },
    {
      id: 'stock', label: '库存', kind: 'system', systemScope: 'external', status: 'unverified',
      detail: 'Check the inventory account and its event support before setup.',
    },
  ],
  edges: [{
    from: 'purchaser', to: 'stock', kind: 'read', label: 'Read stock', status: 'unverified',
    detail: 'Read only; thresholds still need agreement.',
  }],
}

test('operating diagrams round-trip through both card input and viewer projection', () => {
  const parsed = AgentCardDiagramSchema.parse(diagram)
  const spec = AgentCardSpecSchema.parse({
    schemaVersion: 1, title: 'Pub purchasing', blocks: [parsed],
    actions: [{ key: 'edit', label: 'Edit', submits: false, style: 'secondary' }],
  })
  assert.deepEqual(PresentedAgentCardBlockSchema.parse(spec.blocks[0]), parsed)
})

test('an untrusted diagram cannot carry executable source, resource URLs or navigation callbacks', () => {
  for (const property of ['href', 'onClick', 'source', 'mermaid', 'style']) {
    assert.equal(AgentCardDiagramSchema.safeParse({ ...diagram, [property]: 'https://example.test/leak' }).success, false)
    assert.equal(AgentCardDiagramSchema.safeParse({
      ...diagram, nodes: diagram.nodes.map((node) => ({ ...node, [property]: 'https://example.test/leak' })),
    }).success, false)
  }
  assert.equal(AgentCardDiagramSchema.safeParse({
    ...diagram, nodes: [{ ...diagram.nodes[0], id: 'a[evil] --> b' }], edges: [],
  }).success, false)
})

test('diagram references, system scope and readiness details must be explicit and valid', () => {
  const invalid = [
    { ...diagram, nodes: [diagram.nodes[0], diagram.nodes[0]] },
    { ...diagram, edges: [{ ...diagram.edges[0], to: 'missing' }] },
    { ...diagram, nodes: [{ ...diagram.nodes[1], systemScope: undefined }], edges: [] },
    { ...diagram, nodes: [{ ...diagram.nodes[0], systemScope: 'internal' }], edges: [] },
    { ...diagram, nodes: [{ ...diagram.nodes[0], detail: '' }], edges: [] },
    { ...diagram, edges: [{ ...diagram.edges[0], status: 'connected' }] },
  ]
  for (const candidate of invalid) assert.equal(AgentCardDiagramSchema.safeParse(candidate).success, false)
})

test('diagram size is bounded and a card cannot hide it inside folded details', () => {
  assert.equal(AgentCardDiagramSchema.safeParse({
    ...diagram, nodes: Array.from({ length: 25 }, (_, i) => ({ ...diagram.nodes[0], id: `node${i}` })), edges: [],
  }).success, false)
  assert.equal(AgentCardDiagramSchema.safeParse({ ...diagram, edges: Array(49).fill(diagram.edges[0]) }).success, false)
  assert.equal(AgentCardSpecSchema.safeParse({
    schemaVersion: 1, title: 'Proposal', blocks: [{ type: 'details', summary: 'Hidden plan', blocks: [diagram] }],
    actions: [{ key: 'accept', label: 'Accept', submits: true, style: 'primary' }],
  }).success, false)
})
