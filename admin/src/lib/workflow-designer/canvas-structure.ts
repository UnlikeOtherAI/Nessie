import { listWorkflowClassifierPorts, type WorkflowStepBranch } from '@nessie/schemas'

import i18n from '../../i18n/i18n'
import { isRecord, readRecord } from './json'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowDesignerSerializedNode,
} from './types'

export const readSerializedNode = (value: unknown): WorkflowDesignerSerializedNode => {
  if (!isRecord(value)) {
    return {
      outgoingNodeIds: [],
    }
  }

  const positionValue = isRecord(value.position) ? value.position : undefined
  return {
    config: isRecord(value.config) ? value.config : undefined,
    meta: typeof value.meta === 'string' ? value.meta : undefined,
    outgoingNodeIds: Array.isArray(value.outgoingNodeIds)
      ? value.outgoingNodeIds.filter(
          (nodeId): nodeId is string => typeof nodeId === 'string',
        )
      : [],
    position: positionValue
      ? {
          x: typeof positionValue.x === 'number' ? positionValue.x : undefined,
          y: typeof positionValue.y === 'number' ? positionValue.y : undefined,
        }
      : undefined,
    sourceId: typeof value.sourceId === 'string' ? value.sourceId : undefined,
  }
}

// W11: the runtime executes one connected tree, written depth-first — a
// chain that forks only at a classifier, one path per outcome. "The order" is
// only defined when the canvas IS that tree: orphans, merges, a second
// connection out of one connector and cycles produce a structure error
// instead of being silently appended to the end — where they would still
// execute.
export type WorkflowCanvasStructure =
  | { kind: 'empty' }
  | {
      kind: 'tree'
      // The classifier outcome each node runs on; a node on the main path has none.
      branchByNodeId: Map<string, WorkflowStepBranch>
      orderedNodes: WorkflowCanvasNode[]
    }
  | { kind: 'invalid'; error: string; nodeId?: string }

const structureError = (key: string, name?: string, nodeId?: string): WorkflowCanvasStructure => ({
  kind: 'invalid',
  error: i18n.t(`canvasError.${key}`, { ns: 'workflows', ...(name === undefined ? {} : { name }) }),
  ...(nodeId ? { nodeId } : {}),
})

export const analyzeWorkflowCanvasStructure = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
): WorkflowCanvasStructure => {
  if (nodes.length === 0) {
    return { kind: 'empty' }
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const incomingCounts = new Map(nodes.map((node) => [node.id, 0]))
  const outgoing = new Map<string, WorkflowConnection[]>()

  for (const connection of connections) {
    if (!nodeById.has(connection.fromNodeId) || !nodeById.has(connection.toNodeId)) {
      continue
    }
    incomingCounts.set(
      connection.toNodeId,
      (incomingCounts.get(connection.toNodeId) ?? 0) + 1,
    )
    outgoing.set(connection.fromNodeId, [
      ...(outgoing.get(connection.fromNodeId) ?? []),
      connection,
    ])
  }

  for (const [nodeId, count] of incomingCounts) {
    if (count > 1) {
      return structureError('mergeNamed', nodeById.get(nodeId)!.label, nodeId)
    }
  }
  for (const [nodeId, edges] of outgoing) {
    const node = nodeById.get(nodeId)!
    if (node.type !== 'classifier') {
      if (edges.length > 1) return structureError('fanOutNamed', node.label, nodeId)
      continue
    }
    const ports = new Set(listWorkflowClassifierPorts(node.config).map((port) => port.id))
    const used = new Set<string>()
    for (const edge of edges) {
      if (!edge.fromPort || !ports.has(edge.fromPort)) {
        return structureError('unknownOutcomeNamed', node.label, nodeId)
      }
      if (used.has(edge.fromPort)) return structureError('fanOutNamed', node.label, nodeId)
      used.add(edge.fromPort)
    }
  }

  const startNodes = nodes.filter((node) => (incomingCounts.get(node.id) ?? 0) === 0)
  if (startNodes.length !== 1) {
    return structureError(
      startNodes.length === 0 ? 'cycle' : 'disconnected',
      undefined,
      startNodes.length === 0 ? nodes[0]?.id : startNodes[1]?.id,
    )
  }

  // Depth-first, one outcome's whole path before the next: the order the
  // runner executes, in which a classifier always precedes its paths.
  const orderedNodes: WorkflowCanvasNode[] = []
  const branchByNodeId = new Map<string, WorkflowStepBranch>()
  const pending: Array<{ branch?: WorkflowStepBranch; node: WorkflowCanvasNode }> = [
    { node: startNodes[0]! },
  ]
  // Every node has at most one incoming connection, so a walk from the single
  // start cannot reach a node twice. A cycle is unreachable from it and shows
  // up below as nodes the walk never visited.
  while (pending.length > 0) {
    const { branch, node } = pending.pop()!
    orderedNodes.push(node)
    if (branch) branchByNodeId.set(node.id, branch)
    const edges = outgoing.get(node.id) ?? []
    if (node.type !== 'classifier') {
      const next = edges[0] ? nodeById.get(edges[0].toNodeId) : undefined
      if (next) pending.push({ branch, node: next })
      continue
    }
    // Pushed in reverse so the first outcome is walked first.
    for (const port of listWorkflowClassifierPorts(node.config).reverse()) {
      const edge = edges.find((candidate) => candidate.fromPort === port.id)
      const next = edge ? nodeById.get(edge.toNodeId) : undefined
      if (next) pending.push({ branch: { outcome: port.id, step: node.id }, node: next })
    }
  }

  if (orderedNodes.length !== nodes.length) {
    const visitedIds = new Set(orderedNodes.map((node) => node.id))
    const unvisited = nodes.find((node) => !visitedIds.has(node.id))
    return structureError('disconnected', undefined, unvisited?.id)
  }

  return { kind: 'tree', branchByNodeId, orderedNodes }
}

// Execution order when the canvas is one tree; otherwise the canvas order
// (callers degrade, never invent).
export const getLinearWorkflowNodes = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
) => {
  const structure = analyzeWorkflowCanvasStructure(nodes, connections)
  return structure.kind === 'tree' ? structure.orderedNodes : nodes
}

/**
 * The steps whose output a node can bind: the ones on its own path back to
 * the start. A step on another outcome's path is skipped whenever this one
 * runs, so offering its output would offer a binding that fails.
 */
export const getWorkflowUpstreamNodes = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
  nodeId: string,
): WorkflowCanvasNode[] => {
  const steps = nodes.filter((node) => node.type !== 'trigger')
  const stepById = new Map(steps.map((node) => [node.id, node]))
  const stepConnections = connections.filter(
    (connection) => stepById.has(connection.fromNodeId) && stepById.has(connection.toNodeId),
  )
  if (stepConnections.length === 0) {
    // A loaded graph nobody has wired runs in its saved sequence.
    const index = steps.findIndex((node) => node.id === nodeId)
    return index > 0 ? steps.slice(0, index) : []
  }

  const upstream: WorkflowCanvasNode[] = []
  const visited = new Set([nodeId])
  let current = nodeId
  while (true) {
    const incoming = stepConnections.find((connection) => connection.toNodeId === current)
    const previous = incoming ? stepById.get(incoming.fromNodeId) : undefined
    if (!previous || visited.has(previous.id)) break
    visited.add(previous.id)
    upstream.unshift(previous)
    current = previous.id
  }
  return upstream
}

export const buildExecutableNodeConfig = (
  node: WorkflowCanvasNode,
): Record<string, unknown> => {
  const config = readRecord(node.config)

  if (node.type === 'agent') {
    return {
      ...config,
      agentId:
        typeof config.agentId === 'string' && config.agentId.trim()
          ? config.agentId
          : node.sourceId,
    }
  }

  if (node.type === 'tool') {
    return {
      ...config,
      toolName:
        typeof config.toolName === 'string' && config.toolName.trim()
          ? config.toolName
          : node.sourceId,
    }
  }

  // A classifier's config is its step input as it stands.
  if (node.type === 'classifier') {
    return config
  }

  return {
    ...config,
    type:
      typeof config.type === 'string' && config.type.trim()
        ? config.type
        : node.sourceId,
  }
}

export const readWorkflowStepConfig = (step: {
  input?: Record<string, unknown>
}): Record<string, unknown> => {
  const stepInput = readRecord(step.input)
  const runtimeConfig = Object.fromEntries(
    Object.entries(stepInput).filter(([key]) => key !== 'workflowDesigner'),
  )
  if (Object.keys(runtimeConfig).length > 0) {
    return runtimeConfig
  }

  const serializedNode = readSerializedNode(stepInput.workflowDesigner)
  return serializedNode.config ?? {}
}
