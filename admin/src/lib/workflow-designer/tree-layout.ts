import { listWorkflowClassifierPorts } from '@nessie/schemas'

import { CANVAS_NODE_WIDTH, CANVAS_PADDING } from './constants'
import { clamp, getNodeHeight } from './geometry'
import type { WorkflowCanvasNode, WorkflowConnection } from './types'

const COLUMN_GAP = 56
const MIN_COLUMN_GAP = 12
const ROW_GAP = 28

/**
 * Positions for a workflow nobody has laid out by hand — one an agent
 * authored, or a read-only preview. Steps run left to right and each
 * classifier outcome gets a row of its own, so the picture reads as the tree
 * the runner executes.
 *
 * `bounds` is the canvas the cards must stay on: it does not scroll, so a
 * tree wider than it has its columns drawn closer, and a card that still
 * falls outside is brought back to the edge where it can be reached.
 */
export const layoutWorkflowTree = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
  bounds?: { height: number; width: number },
): {
  connections: WorkflowConnection[]
  height: number
  nodes: WorkflowCanvasNode[]
  width: number
} => {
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
  // Roots first; anything they never reach (a cycle) still gets a place.
  const order = [...nodes.filter((entry) => !hasIncoming.has(entry.id)), ...nodes]

  const arrange = (columnStep: number) => {
    const placed = new Map<string, { depth: number; node: WorkflowCanvasNode }>()
    // Returns the height the node's whole subtree occupies below `top`.
    const place = (node: WorkflowCanvasNode, depth: number, top: number): number => {
      if (placed.has(node.id)) return 0
      placed.set(node.id, { depth, node: { ...node, x: CANVAS_PADDING + depth * columnStep, y: top } })
      let cursor = top
      for (const child of childrenOf(node)) {
        const used = place(child, depth + 1, cursor)
        if (used > 0) cursor += used + ROW_GAP
      }
      return Math.max(getNodeHeight(node), cursor - ROW_GAP - top)
    }
    let top = CANVAS_PADDING
    for (const node of order) {
      const used = place(node, 0, top)
      if (used > 0) top += used + ROW_GAP
    }
    const depth = Math.max(0, ...[...placed.values()].map((entry) => entry.depth))
    return {
      depth,
      height: Math.max(top - ROW_GAP, CANVAS_PADDING) + CANVAS_PADDING,
      placed,
      width: CANVAS_PADDING * 2 + depth * columnStep + CANVAS_NODE_WIDTH,
    }
  }

  let layout = arrange(CANVAS_NODE_WIDTH + COLUMN_GAP)
  if (bounds && layout.width > bounds.width && layout.depth > 0) {
    const room = (bounds.width - CANVAS_PADDING * 2 - CANVAS_NODE_WIDTH) / layout.depth
    layout = arrange(Math.max(CANVAS_NODE_WIDTH + MIN_COLUMN_GAP, Math.floor(room)))
  }

  return {
    connections,
    height: layout.height,
    nodes: nodes.map((node) => {
      const positioned = layout.placed.get(node.id)!.node
      if (!bounds) return positioned
      const maxX = Math.max(CANVAS_PADDING, bounds.width - CANVAS_NODE_WIDTH - CANVAS_PADDING)
      const maxY = Math.max(CANVAS_PADDING, bounds.height - getNodeHeight(node) - CANVAS_PADDING)
      return {
        ...positioned,
        x: clamp(positioned.x, CANVAS_PADDING, maxX),
        y: clamp(positioned.y, CANVAS_PADDING, maxY),
      }
    }),
    width: layout.width,
  }
}
