import type { AgentSpecialistGraph } from '@nessie/schemas'
import type { TeamDiagramGraph } from './team-diagram'

export const specialistTeamDiagram = (
  graph: AgentSpecialistGraph,
  labels: { temporary: string; disabled: string },
): TeamDiagramGraph => ({
  nodes: graph.nodes.map((node) => ({
    id: node.agentId,
    label: `${node.temporary ? `${labels.temporary}: ` : ''}${node.name}`,
    ...(node.role ? { caption: node.role } : {}),
    href: node.temporary && node.runId
      ? `/admin/agents/${graph.rootAgentId}?tab=activity`
      : `/admin/agents/${node.agentId}?tab=sub-agents${node.agentId === graph.rootAgentId && graph.rootRunId
        ? `&job=${encodeURIComponent(graph.rootRunId)}` : ''}`,
    temporary: node.temporary === true,
  })),
  edges: graph.edges.map((edge) => ({
    from: edge.coordinatorAgentId,
    to: edge.specialistAgentId,
    ...(edge.enabled ? {} : { label: labels.disabled }),
    temporary: edge.temporary === true,
    disabled: !edge.enabled,
  })),
})
