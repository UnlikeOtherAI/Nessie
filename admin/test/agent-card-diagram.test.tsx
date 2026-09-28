import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentCardDiagram } from '@nessie/schemas'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { AgentCardBlocks } from '../src/components/features/channels/AgentCardBlocks.js'
import { agentCardDiagram, type AgentCardDiagramLabels } from '../src/lib/agent-card-diagram.js'
import { teamDiagramSource } from '../src/lib/team-diagram.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const labels: AgentCardDiagramLabels = {
  node: { agent: 'Agent', internal: 'Internal system', external: 'External system', trigger: 'Trigger' },
  status: { ready: 'Ready', needs_setup: 'Needs setup', unverified: 'Unverified' },
  edge: { delegation: 'Delegates', read: 'Reads', write: 'Writes', sync: 'Synchronises', trigger: 'Activates' },
}
const diagram: AgentCardDiagram = {
  type: 'diagram',
  nodes: [
    { id: 'pm', label: 'Správce projektu', kind: 'agent', status: 'needs_setup', detail: 'Create after review.' },
    { id: 'board', label: 'Tickets', kind: 'system', systemScope: 'internal', status: 'ready',
      detail: 'Existing tickets inspected.' },
    { id: 'jira', label: 'Jira "<script>"', kind: 'system', systemScope: 'external', status: 'unverified',
      detail: 'Check write access and webhook availability.' },
  ],
  edges: [
    { from: 'pm', to: 'board', kind: 'read', label: 'Open tickets', status: 'ready', detail: 'Read-only grant.' },
    { from: 'pm', to: 'jira', kind: 'write', label: 'Browser update', status: 'needs_setup',
      detail: 'Authorize the browser account before any updates.' },
  ],
}

test('operating proposals preserve direction, scope and readiness without borrowing saved roster semantics', () => {
  const graph = agentCardDiagram(diagram, labels)
  assert.match(graph.nodes[0]!.label, /Správce projektu · Agent · Needs setup/)
  assert.match(graph.nodes[1]!.label, /Internal system · Ready/)
  assert.match(graph.nodes[2]!.label, /External system · Unverified/)
  assert.equal(graph.edges[0]!.relationship, 'Reads → Tickets')
  assert.equal(graph.edges[1]!.detail, 'Authorize the browser account before any updates.')
  assert.ok(graph.nodes.every((node) => node.href === undefined))
  assert.ok(graph.edges.every((edge) => !edge.temporary))
  assert.doesNotMatch(teamDiagramSource(graph), /<script>|-\.->|click |style /)
})

test('the existing card exposes the thumbnail and equivalent evidence even before Mermaid loads', () => {
  const html = renderToStaticMarkup(React.createElement(MemoryRouter, {}, React.createElement(AgentCardBlocks, {
    blocks: [diagram], disabled: false, onSecretChange: () => {}, onValueChange: () => {},
    providedSecretKeys: [], secrets: {}, settled: false, values: {},
  })))
  assert.match(html, /data-testid="agent-card-diagram"/)
  assert.match(html, /team-diagram-thumbnail-button/)
  assert.match(html, /Create after review\./)
  assert.match(html, /Check write access and webhook availability\./)
  assert.match(html, /Authorize the browser account before any updates\./)
  assert.doesNotMatch(html, /<script>|role="link"|<details class="agent-card-details"/)
})
