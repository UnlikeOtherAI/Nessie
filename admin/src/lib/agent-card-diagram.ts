import type { AgentCardDiagram } from '@nessie/schemas'
import type { TeamDiagramGraph } from './team-diagram'

type DiagramNode = AgentCardDiagram['nodes'][number]
type DiagramEdge = AgentCardDiagram['edges'][number]
export type AgentCardDiagramLabels = {
  node: Record<'agent' | 'internal' | 'external' | 'trigger', string>
  status: Record<DiagramNode['status'], string>
  edge: Record<DiagramEdge['kind'], string>
}

/** The proposal is a read-only projection, never saved roster data or navigation. */
export const agentCardDiagram = (diagram: AgentCardDiagram, labels: AgentCardDiagramLabels): TeamDiagramGraph => ({
  nodes: diagram.nodes.map((node) => ({
    id: node.id,
    label: `${node.label} · ${labels.node[node.kind === 'system' ? node.systemScope! : node.kind]}`
      + ` · ${labels.status[node.status]}`,
    detail: node.detail,
  })),
  edges: diagram.edges.map((edge) => ({
    from: edge.from,
    to: edge.to,
    label: `${labels.edge[edge.kind]}: ${edge.label} · ${labels.status[edge.status]}`,
    relationship: `${labels.edge[edge.kind]} → ${diagram.nodes.find((node) => node.id === edge.to)?.label ?? ''}`,
    detail: edge.detail,
  })),
})
