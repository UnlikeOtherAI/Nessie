import { listWorkflowClassifierPorts } from '@nessie/schemas'

import { CANVAS_NODE_GAP_X, CANVAS_NODE_GAP_Y, CANVAS_NODE_WIDTH } from './constants'
import { getNodeHeight } from './geometry'
import type { WorkflowCanvasNode, WorkflowConnection } from './types'

const COLUMN = CANVAS_NODE_WIDTH + CANVAS_NODE_GAP_X

/**
 * Positions for a workflow with a classifier that nobody has laid out by
 * hand — one an agent authored, or a read-only preview. Steps run left to
 * right from the origin and each outcome gets a row of its own, so the picture
 * reads as the tree the runner executes; the viewport fits whatever that
 * produces into view.
 */
export const layoutWorkflowTree = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
): { height: number; nodes: WorkflowCanvasNode[]; width: number } => {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const hasIncoming = new Set(connections.map((connection) => connection.toNodeId))
  const childrenOf = (node: WorkflowCanvasNode): WorkflowCanvasNode[] => {
    const edges = connections.filter((connection) => connection.fromNodeId === node.id)
    const portOrder = node.type === 'classifier'
      ? listWorkflowClassifierPorts(node.config).map((port) => port.id)
      : []
    return [...edges]
      .sort((left, right) => portOrder.indexOf(left.fromPort ?? '') - portOrder.indexOf(right.fromPort ?? ''))
      .flatMap((edge) => nodeById.get(edge.toNodeId) ?? [])
  }

  const placed = new Map<string, WorkflowCanvasNode>()
  let width = 0
  // Returns the height the node's whole subtree occupies below `top`.
  const place = (node: WorkflowCanvasNode, depth: number, top: number): number => {
    if (placed.has(node.id)) return 0
    placed.set(node.id, { ...node, x: depth * COLUMN, y: top })
    width = Math.max(width, depth * COLUMN + CANVAS_NODE_WIDTH)
    let cursor = top
    for (const child of childrenOf(node)) {
      const used = place(child, depth + 1, cursor)
      if (used > 0) cursor += used + CANVAS_NODE_GAP_Y
    }
    return Math.max(getNodeHeight(node), cursor - CANVAS_NODE_GAP_Y - top)
  }

  let top = 0
  // Roots first; anything they never reach (a cycle) still gets a place.
  for (const node of [...nodes.filter((entry) => !hasIncoming.has(entry.id)), ...nodes]) {
    const used = place(node, 0, top)
    if (used > 0) top += used + CANVAS_NODE_GAP_Y
  }

  return {
    height: Math.max(0, top - CANVAS_NODE_GAP_Y),
    nodes: nodes.map((node) => placed.get(node.id)!),
    width,
  }
}
