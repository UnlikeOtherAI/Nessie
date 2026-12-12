import { createHash, randomUUID } from 'node:crypto'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { Agent, PrismaClient } from '@prisma/client'
import {
  AgentSpecialistGraphSchema, type AgentSpecialistGraph, type AgentSpecialistNode,
  type AgentSpecialistEdge, type AuthorizedActionContext,
} from '@nessie/schemas'
import { AgentSpecialistError, requireSpecialistAgent, resolveSpecialistViewer } from './agent-specialist-access.js'
import { addSpecialistJobGraph, listSpecialistGraphJobs } from './agent-specialist-jobs.js'
import { isOrganisationModelLane } from './model-lanes.js'

export const SPECIALIST_GRAPH_MAX_NODES = 80
export const SPECIALIST_GRAPH_MAX_EDGES = 160

export const projectSpecialistNode = (agent: Agent, canEdit: boolean): AgentSpecialistNode => ({
  agentId: agent.id, name: agent.name, role: agent.role,
  provider: agent.provider, model: agent.model,
  // An agent on the organisation's models is named by its level, never a model.
  ...(isOrganisationModelLane(agent) ? { modelTier: agent.modelTier } : {}),
  status: agent.status, canEdit,
})

type GraphSnapshot = Omit<AgentSpecialistGraph, 'revision' | 'jobs' | 'rootRunId' | 'assignments'>
const SnapshotSchema = AgentSpecialistGraphSchema.omit({
  revision: true, jobs: true, rootRunId: true, assignments: true,
})

/** Bound traversal after visibility filtering: even identifiers cannot leak. */
export const projectConnectedSpecialistGraph = (
  rootAgentId: string,
  nodes: AgentSpecialistNode[],
  edges: AgentSpecialistEdge[],
): GraphSnapshot => {
  const byId = new Map(nodes.map((node) => [node.agentId, node]))
  const ids = new Set([rootAgentId])
  const queue = [rootAgentId]
  let truncated = false
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]
    for (const edge of edges) {
      const next = edge.coordinatorAgentId === id ? edge.specialistAgentId
        : edge.specialistAgentId === id ? edge.coordinatorAgentId : null
      if (!next || ids.has(next) || !byId.has(next)) continue
      if (ids.size >= SPECIALIST_GRAPH_MAX_NODES) { truncated = true; continue }
      ids.add(next)
      queue.push(next)
    }
  }
  const connectedEdges = edges.filter((edge) => ids.has(edge.coordinatorAgentId) && ids.has(edge.specialistAgentId))
  return {
    rootAgentId, canEdit: byId.get(rootAgentId)?.canEdit ?? false,
    nodes: nodes.filter((node) => ids.has(node.agentId)),
    edges: connectedEdges.slice(0, SPECIALIST_GRAPH_MAX_EDGES),
    truncated: truncated || connectedEdges.length > SPECIALIST_GRAPH_MAX_EDGES,
  }
}

const currentSnapshot = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  rootAgentId: string,
): Promise<GraphSnapshot> => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  await requireSpecialistAgent(prisma, viewer, rootAgentId)
  const agents = await prisma.agent.findMany({ where: viewer.where, orderBy: { id: 'asc' } })
  const permitted = agents.map((agent) => agent.id)
  const rows = await prisma.agentSpecialist.findMany({
    where: {
      organizationId: viewer.actor.organizationId,
      coordinatorAgentId: { in: permitted }, specialistAgentId: { in: permitted },
    },
    orderBy: { id: 'asc' },
  })
  const projected = projectConnectedSpecialistGraph(rootAgentId,
    agents.map((agent) => projectSpecialistNode(agent, false)),
    rows.map((edge) => ({
      id: edge.id, coordinatorAgentId: edge.coordinatorAgentId, specialistAgentId: edge.specialistAgentId,
      purpose: edge.purpose, enabled: edge.enabled, canEdit: false, canRemove: false,
    })))
  return projected
}

export const loadAgentSpecialistGraph = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  rootAgentId: string,
  options: { revision?: string; rootRunId?: string } = {},
): Promise<AgentSpecialistGraph> => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  const root = await requireSpecialistAgent(prisma, viewer, rootAgentId)
  let snapshot: GraphSnapshot
  let revision: string
  if (options.revision) {
    const saved = await prisma.operationReceipt.findFirst({
      where: {
        id: options.revision,
        scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_SPECIALIST_GRAPH,
        organizationId: viewer.actor.organizationId,
        scopeId: rootAgentId,
      },
    })
    if (!saved || !saved.id) throw new AgentSpecialistError('SPECIALIST_REVISION_NOT_FOUND', 'Team revision not found.', 404)
    snapshot = SnapshotSchema.parse(saved.payload)
    revision = saved.id
  } else {
    snapshot = await currentSnapshot(prisma, context, rootAgentId)
    // Runtime status and viewer edit controls are not configuration revisions.
    const contentHash = createHash('sha256').update(JSON.stringify({
      ...snapshot, nodes: snapshot.nodes.map(({ status: _status, ...node }) => node),
    })).digest('hex')
    const receiptKey = {
      scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_SPECIALIST_GRAPH,
      scopeId: rootAgentId,
      operationKey: contentHash,
    }
    // Concurrent loads of one unsaved graph race to insert the same revision.
    // Prisma's upsert is not atomic against that and the loser fails on the
    // unique key, so insert-or-nothing and let every caller read the kept row.
    await prisma.operationReceipt.createMany({
      data: [{
        ...receiptKey,
        id: randomUUID(),
        organizationId: viewer.actor.organizationId,
        payload: snapshot,
      }],
      skipDuplicates: true,
    })
    const saved = await prisma.operationReceipt.findUniqueOrThrow({
      where: { scopeKind_scopeId_operationKey: receiptKey },
      select: { id: true },
    })
    revision = saved.id!
  }
  const currentAgents = await prisma.agent.findMany({
    where: { AND: [viewer.where], id: { in: snapshot.nodes.map((node) => node.agentId) } },
  })
  const current = new Map(currentAgents.map((agent) => [agent.id, agent]))
  const editable = new Map(await Promise.all(currentAgents.map(async (agent) =>
    [agent.id, await viewer.canEdit(agent)] as const)))
  const graph: AgentSpecialistGraph = {
    ...snapshot, revision, canEdit: await viewer.canEdit(root),
    nodes: snapshot.nodes.filter((node) => current.has(node.agentId)).map((node) => ({
      ...node, status: current.get(node.agentId)!.status, canEdit: editable.get(node.agentId) ?? false,
    })),
    edges: snapshot.edges.filter((edge) => current.has(edge.coordinatorAgentId) && current.has(edge.specialistAgentId))
      .map((edge) => ({
        ...edge,
        canEdit: Boolean(editable.get(edge.coordinatorAgentId) && editable.get(edge.specialistAgentId)),
        canRemove: Boolean(editable.get(edge.coordinatorAgentId) || editable.get(edge.specialistAgentId)),
      })),
    jobs: await listSpecialistGraphJobs(prisma, context, rootAgentId), assignments: [],
  }
  // A hidden intermediary must not leave a readable but disconnected branch
  // advertising the private historical relationship through its presence.
  const connected = projectConnectedSpecialistGraph(rootAgentId, graph.nodes, graph.edges)
  graph.nodes = connected.nodes
  graph.edges = connected.edges
  graph.truncated ||= connected.truncated
  if (options.rootRunId) await addSpecialistJobGraph(prisma, context, graph, options.rootRunId)
  return AgentSpecialistGraphSchema.parse(graph)
}

export const listAgentSpecialistCandidates = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  rootAgentId: string,
): Promise<{ agents: AgentSpecialistNode[] }> => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  const root = await requireSpecialistAgent(prisma, viewer, rootAgentId)
  if (!await viewer.canEdit(root)) throw new AgentSpecialistError('SPECIALIST_EDIT_DENIED', 'You cannot edit this agent’s team.')
  const agents = await prisma.agent.findMany({
    where: { AND: [viewer.where], id: { not: rootAgentId } }, orderBy: { name: 'asc' },
  })
  const nodes = await Promise.all(agents.map(async (agent) =>
    await viewer.canEdit(agent) ? projectSpecialistNode(agent, true) : null))
  return { agents: nodes.filter((node): node is AgentSpecialistNode => node !== null) }
}
