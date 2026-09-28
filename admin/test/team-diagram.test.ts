import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTeamDiagram, teamDiagramSource } from '../src/lib/team-diagram.js'

test('the approved top-down chart preserves shared identities and temporary branches', () => {
  const graph = parseTeamDiagram(`flowchart TD
    CTO[CTO: coordinate] --> Library[Documentation researcher]
    CTO --> PM[Project manager]
    PM --> Review[Reviewer]
    Library --> Review
    Library -.-> Temp[Temporary worker: architecture documents]`)
  assert.ok(graph)
  assert.equal(graph.nodes.length, 5)
  assert.equal(graph.edges.filter((edge) => edge.to === 'Review').length, 2)
  assert.equal(graph.nodes.find((node) => node.id === 'Temp')?.temporary, true)
  assert.match(teamDiagramSource(graph), /n1 -\.-> n4/u)
})

test('diagram prose cannot inject Mermaid syntax, HTML, callbacks or configuration', () => {
  for (const unsafe of [
    'flowchart TD\nA[Agent]\nclick A "https://example.com"',
    'flowchart TD\nA[Agent]\nstyle A fill:url(https://example.com/pixel)',
    '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\nA[Agent]',
    'flowchart TD\nA[<img src=x onerror=alert(1)>]',
    'flowchart TD\nA@{ img: "https://example.com/pixel" }',
    'flowchart TD\nA[Agent] -->',
  ]) assert.equal(parseTeamDiagram(unsafe), null, unsafe)
  const generated = teamDiagramSource({
    nodes: [{ id: 'unsafe-id] --> bad[', label: 'Agent "<script>& #10; [bad]' }], edges: [],
  })
  assert.doesNotMatch(generated, /unsafe-id|<script>|\[bad\]/u)
  assert.match(generated, /#34;#60;script#62;/u)
})

test('drafts are bounded, multilingual and never carry navigation targets', () => {
  const graph = parseTeamDiagram('flowchart TD\nA[Čtenář dokumentace] -->|ověří výsledek| B[Réviseur]')
  assert.ok(graph)
  assert.equal(graph.nodes[0]?.label, 'Čtenář dokumentace')
  assert.ok(graph.nodes.every((node) => !node.href))
  assert.equal(parseTeamDiagram(`flowchart TD\n${'A[a]\n'.repeat(7_000)}`), null)
})
