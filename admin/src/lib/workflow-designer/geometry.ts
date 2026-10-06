import { listWorkflowClassifierPorts } from '@nessie/schemas'

import {
  CANVAS_CLASSIFIER_FOOTER_HEIGHT,
  CANVAS_CLASSIFIER_HEADER_HEIGHT,
  CANVAS_CLASSIFIER_PORT_ROW_HEIGHT,
  CANVAS_NODE_HANDLE_Y,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  CANVAS_PADDING,
  nodeThemes,
} from './constants'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowConnectionCandidate,
  WorkflowConnectionLayout,
  WorkflowDraftConnection,
  WorkflowHoveredHandle,
} from './types'

/** Shared by the editable designer and read-only workflow previews. */
export const getWorkflowConnectionLayouts = (
  nodes: WorkflowCanvasNode[],
  connections: WorkflowConnection[],
): WorkflowConnectionLayout[] =>
  connections.flatMap((connection) => {
    const sourceNode = nodes.find((node) => node.id === connection.fromNodeId)
    const targetNode = nodes.find((node) => node.id === connection.toNodeId)
    if (!sourceNode || !targetNode) return []

    const geometry = getConnectionGeometry(
      getNodeOutputAnchor(sourceNode, connection.fromPort),
      getNodeInputAnchor(targetNode),
    )
    return [{
      color: nodeThemes[sourceNode.type].border,
      id: connection.id,
      midpoint: geometry.midpoint,
      path: geometry.path,
    }]
  })

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

export const getNodeInputAnchor = (node: WorkflowCanvasNode) => ({
  x: node.x,
  y: node.y + CANVAS_NODE_HANDLE_Y,
})

// A classifier card grows by one row per path out; every other card is one size.
export const getNodeHeight = (node: WorkflowCanvasNode): number =>
  node.type === 'classifier'
    ? CANVAS_CLASSIFIER_HEADER_HEIGHT
      + Math.max(1, listWorkflowClassifierPorts(node.config).length) * CANVAS_CLASSIFIER_PORT_ROW_HEIGHT
      + CANVAS_CLASSIFIER_FOOTER_HEIGHT
    : CANVAS_NODE_HEIGHT

/** Where a classifier outcome's connector sits, measured from the card's top. */
export const getClassifierPortOffsetY = (portIndex: number): number =>
  CANVAS_CLASSIFIER_HEADER_HEIGHT
  + portIndex * CANVAS_CLASSIFIER_PORT_ROW_HEIGHT
  + CANVAS_CLASSIFIER_PORT_ROW_HEIGHT / 2

export const getNodeOutputAnchor = (node: WorkflowCanvasNode, port?: string) => {
  if (node.type !== 'classifier') {
    return { x: node.x + CANVAS_NODE_WIDTH, y: node.y + CANVAS_NODE_HANDLE_Y }
  }
  const portIndex = listWorkflowClassifierPorts(node.config).findIndex((entry) => entry.id === port)
  return {
    x: node.x + CANVAS_NODE_WIDTH,
    y: node.y + getClassifierPortOffsetY(Math.max(0, portIndex)),
  }
}

export const getConnectionGeometry = (
  start: { x: number; y: number },
  end: { x: number; y: number },
) => {
  // Cards drawn close together get a curve no wider than the gap between
  // them; the fixed minimum would overshoot both and loop back on itself.
  const reach = end.x - start.x
  const curveOffset = reach >= 0 && reach < 128
    ? Math.max(reach / 2, 12)
    : Math.max(Math.abs(reach) * 0.45, 64)
  const startControl = {
    x: start.x + curveOffset,
    y: start.y,
  }
  const endControl = {
    x: end.x - curveOffset,
    y: end.y,
  }

  const midpoint = {
    x:
      start.x * 0.125 +
      startControl.x * 0.375 +
      endControl.x * 0.375 +
      end.x * 0.125,
    y:
      start.y * 0.125 +
      startControl.y * 0.375 +
      endControl.y * 0.375 +
      end.y * 0.125,
  }

  return {
    midpoint,
    path: [
      `M ${start.x} ${start.y}`,
      `C ${startControl.x} ${startControl.y},`,
      `${endControl.x} ${endControl.y},`,
      `${end.x} ${end.y}`,
    ].join(' '),
  }
}

export const getOppositeHandleKind = (handleKind: 'input' | 'output') =>
  handleKind === 'input' ? 'output' : 'input'

export const getDraftConnectionCandidate = (
  draftConnection: WorkflowDraftConnection,
  hoveredHandle: WorkflowHoveredHandle | null,
) : WorkflowConnectionCandidate | null => {
  if (!hoveredHandle) {
    return null
  }

  const expectedTargetHandleKind = getOppositeHandleKind(
    draftConnection.startHandleKind,
  )
  if (hoveredHandle.kind !== expectedTargetHandleKind) {
    return null
  }

  if (draftConnection.startHandleKind === 'output') {
    return {
      fromNodeId: draftConnection.startNodeId,
      ...(draftConnection.startPort ? { fromPort: draftConnection.startPort } : {}),
      toNodeId: hoveredHandle.nodeId,
    }
  }

  return {
    fromNodeId: hoveredHandle.nodeId,
    ...(hoveredHandle.port ? { fromPort: hoveredHandle.port } : {}),
    toNodeId: draftConnection.startNodeId,
  }
}

// W11: the runtime executes one connected tree — a chain that forks only at
// a classifier, one path per outcome — so the canvas must refuse to draw what
// it cannot execute: cycles, a second connection out of one connector, and
// merges (multiple incoming) are rejected here rather than silently
// linearized away in serialization.ts.
const connectionWouldCreateCycle = (
  candidateConnection: WorkflowConnectionCandidate,
  connections: WorkflowConnection[],
): boolean => {
  const outgoingByNodeId = new Map<string, string[]>()
  for (const connection of connections) {
    const list = outgoingByNodeId.get(connection.fromNodeId) ?? []
    list.push(connection.toNodeId)
    outgoingByNodeId.set(connection.fromNodeId, list)
  }

  // Reachable(from candidate.toNodeId) must not contain candidate.fromNodeId.
  const visited = new Set<string>()
  const stack = [candidateConnection.toNodeId]
  while (stack.length > 0) {
    const nodeId = stack.pop()!
    if (nodeId === candidateConnection.fromNodeId) {
      return true
    }
    if (visited.has(nodeId)) {
      continue
    }
    visited.add(nodeId)
    for (const next of outgoingByNodeId.get(nodeId) ?? []) {
      stack.push(next)
    }
  }
  return false
}

export const isInvalidWorkflowConnection = (
  candidateConnection: WorkflowConnectionCandidate,
  connections: WorkflowConnection[],
) =>
  candidateConnection.fromNodeId === candidateConnection.toNodeId ||
  connections.some(
    (connection) =>
      connection.fromNodeId === candidateConnection.fromNodeId &&
      connection.toNodeId === candidateConnection.toNodeId,
  ) ||
  // One connection per connector: a classifier has a connector per outcome,
  // every other node has one.
  connections.some(
    (connection) =>
      connection.fromNodeId === candidateConnection.fromNodeId &&
      (connection.fromPort ?? null) === (candidateConnection.fromPort ?? null),
  ) ||
  connections.some(
    (connection) => connection.toNodeId === candidateConnection.toNodeId,
  ) ||
  connectionWouldCreateCycle(candidateConnection, connections)

export const getCanvasInsertionPoint = (canvasElement: HTMLDivElement | null, offset: number) => {
  if (!canvasElement) {
    return {
      x: CANVAS_PADDING + offset,
      y: CANVAS_PADDING + offset,
    }
  }

  const canvasBounds = canvasElement.getBoundingClientRect()
  const maxX = Math.max(
    CANVAS_PADDING,
    canvasBounds.width - CANVAS_NODE_WIDTH - CANVAS_PADDING,
  )
  const maxY = Math.max(
    CANVAS_PADDING,
    canvasBounds.height - CANVAS_NODE_HEIGHT - CANVAS_PADDING,
  )

  return {
    x: clamp(
      canvasBounds.width / 2 - CANVAS_NODE_WIDTH / 2 + offset,
      CANVAS_PADDING,
      maxX,
    ),
    y: clamp(
      canvasBounds.height / 2 - CANVAS_NODE_HEIGHT / 2 + offset,
      CANVAS_PADDING,
      maxY,
    ),
  }
}
