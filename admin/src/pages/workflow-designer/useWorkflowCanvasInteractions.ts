import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listWorkflowClassifierOutcomes } from '@nessie/schemas'
import type {
  Dispatch,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  SetStateAction,
} from 'react'
import { nodeThemes } from '../../lib/workflow-designer/constants'
import {
  getWorkflowConnectionLayouts,
  getDraftConnectionCandidate,
  getNodeInputAnchor,
  getNodeOutputAnchor,
  isInvalidWorkflowConnection,
} from '../../lib/workflow-designer/geometry'
import type {
  WorkflowCanvasNode,
  WorkflowConnection,
  WorkflowConnectionCandidate,
  WorkflowConnectionLayout,
  WorkflowDraftConnection,
  WorkflowHoveredHandle,
} from '../../lib/workflow-designer/types'
import type { CanvasPoint, WorkflowViewport } from '../../lib/workflow-designer/viewport'

/**
 * Dragging steps and drawing connections. Both happen in world coordinates:
 * a pointer's movement is divided by the zoom before it moves a step, and a
 * connection being drawn follows the pointer's world position, so the canvas
 * behaves the same at every zoom.
 */

type UseWorkflowCanvasInteractionsInput = {
  connections: WorkflowConnection[]
  setConnections: Dispatch<SetStateAction<WorkflowConnection[]>>
  nodes: WorkflowCanvasNode[]
  setNodes: Dispatch<SetStateAction<WorkflowCanvasNode[]>>
  setSelectedNodeId: Dispatch<SetStateAction<string | null>>
  /** The hand tool pans from anywhere, so a press on a step is not a drag then. */
  effectiveToolRef: MutableRefObject<'pan' | 'select'>
  /** The pointer's world position, read from the live viewport. */
  toWorld: (clientX: number, clientY: number) => CanvasPoint
  viewportRef: MutableRefObject<WorkflowViewport>
}

export type WorkflowNodeDragState = {
  moved: boolean
  nodeId: string
  originX: number
  originY: number
  pointerId: number
  startClientX: number
  startClientY: number
}

const DRAG_THRESHOLD = 3

// Touch captures pointer events at the start button. Resolve the real target
// from the release coordinates, even if the last move has not rendered yet.
const handleAt = (event: PointerEvent): WorkflowHoveredHandle | null => {
  const element = document.elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-workflow-node-id][data-workflow-handle-kind]')
  if (!element) return null
  const { workflowNodeId: nodeId, workflowHandleKind: kind, workflowPort: port } = element.dataset
  return nodeId && (kind === 'input' || kind === 'output') ? { nodeId, kind, port } : null
}

const sameHandle = (a: WorkflowHoveredHandle | null, b: WorkflowHoveredHandle) =>
  a?.nodeId === b.nodeId && a.kind === b.kind && a.port === b.port

type HandlePress = {
  handle: WorkflowHoveredHandle
  pointerId: number
  x: number
  y: number
}

export function useWorkflowGraphEdits({ nodes, connections, setNodes, setConnections }:
  Pick<UseWorkflowCanvasInteractionsInput, 'nodes' | 'connections' | 'setNodes' | 'setConnections'>) {
  const moveNode = useCallback((nodeId: string, x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    setNodes((current) => current.map((node) => node.id === nodeId
      ? { ...node, x: Math.round(x), y: Math.round(y) } : node))
  }, [setNodes])
  const connectNodes = useCallback((candidate: WorkflowConnectionCandidate) => {
    const source = nodes.find((node) => node.id === candidate.fromNodeId)
    const target = nodes.find((node) => node.id === candidate.toNodeId)
    if (!source || !target || target.type === 'trigger'
      || (source.type === 'classifier' ? !listWorkflowClassifierOutcomes(source.config)
        .some((outcome) => !outcome.stops && outcome.id === candidate.fromPort) : Boolean(candidate.fromPort))
      || isInvalidWorkflowConnection(candidate, connections)) return false
    setConnections((current) => isInvalidWorkflowConnection(candidate, current) ? current
      : [...current, { ...candidate, id: crypto.randomUUID() }])
    return true
  }, [connections, nodes, setConnections])

  return { moveNode, connectNodes }
}

export const useWorkflowCanvasInteractions = ({
  connections,
  setConnections,
  nodes,
  setNodes,
  setSelectedNodeId,
  effectiveToolRef,
  toWorld,
  viewportRef,
}: UseWorkflowCanvasInteractionsInput) => {
  const dragStateRef = useRef<WorkflowNodeDragState | null>(null)

  const handlePress = useRef<HandlePress | null>(null)
  const [active, setActive] = useState<WorkflowHoveredHandle | null>(null)
  const [draftConnection, setDraftConnection] = useState<WorkflowDraftConnection | null>(null)
  const [hoveredHandle, setHoveredHandle] = useState<WorkflowHoveredHandle | null>(null)
  const [hoveredConnectionId, setHoveredConnectionId] = useState<string | null>(null)
  const [isDraggingNode, setIsDraggingNode] = useState(false)
  const selectNode = (nodeId: string) => {
    if (!nodes.some((node) => node.id === nodeId)) return false
    setSelectedNodeId(nodeId)
    return true
  }
  const { moveNode, connectNodes } = useWorkflowGraphEdits({ nodes, connections, setNodes, setConnections })

  const connectionLayouts = useMemo<WorkflowConnectionLayout[]>(
    () => getWorkflowConnectionLayouts(nodes, connections),
    [connections, nodes],
  )

  const invalidDraftTarget = useMemo(() => {
    if (!draftConnection || !hoveredHandle) {
      return null
    }

    if (hoveredHandle.kind === draftConnection.startHandleKind) {
      return hoveredHandle
    }

    const candidateConnection = getDraftConnectionCandidate(
      draftConnection,
      hoveredHandle,
    )
    if (!candidateConnection) {
      return null
    }

    if (isInvalidWorkflowConnection(candidateConnection, connections)) {
      return hoveredHandle
    }

    return null
  }, [connections, draftConnection, hoveredHandle])

  const join = useCallback((first: WorkflowHoveredHandle, second: WorkflowHoveredHandle) => {
    const candidate = getDraftConnectionCandidate({
      startHandleKind: first.kind, startNodeId: first.nodeId, startPort: first.port,
    }, second)
    if (candidate) connectNodes(candidate)
    setActive(null)
  }, [connectNodes])

  const activate = useCallback((handle: WorkflowHoveredHandle) => {
    if (active && active.kind !== handle.kind) join(active, handle)
    else setActive(sameHandle(active, handle) ? null : handle)
  }, [active, join])

  const cancelConnection = useCallback(() => {
    handlePress.current = null
    setDraftConnection(null)
    setHoveredHandle(null)
    setActive(null)
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancelConnection()
        setHoveredConnectionId(null)
      }
    }
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Element && !event.target.closest('[data-workflow-handle-kind]')) {
        setActive(null)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('click', dismiss, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('click', dismiss, true)
    }
  }, [cancelConnection])

  useEffect(() => {
    const stopNodeDrag = (pointerId?: number) => {
      const dragState = dragStateRef.current
      if (!dragState) {
        return
      }

      if (typeof pointerId === 'number' && dragState.pointerId !== pointerId) {
        return
      }

      dragStateRef.current = null
      setIsDraggingNode(false)
    }

    const handlePointerMove = (event: PointerEvent) => {
      const dragState = dragStateRef.current

      if (dragState && dragState.pointerId === event.pointerId) {
        const dx = event.clientX - dragState.startClientX
        const dy = event.clientY - dragState.startClientY
        if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
          dragState.moved = true
        }
        if (dragState.moved) {
          const zoom = viewportRef.current.zoom
          moveNode(dragState.nodeId, dragState.originX + dx / zoom, dragState.originY + dy / zoom)
        }
      }

      if (handlePress.current?.pointerId === event.pointerId) {
        setHoveredHandle(handleAt(event))
        const point = toWorld(event.clientX, event.clientY)
        setDraftConnection((currentDraft) =>
          currentDraft ? { ...currentDraft, x: point.x, y: point.y } : currentDraft,
        )
      }
    }

    const handlePointerUp = (event: PointerEvent) => {
      stopNodeDrag(event.pointerId)

      const press = handlePress.current
      if (!press || press.pointerId !== event.pointerId) return
      handlePress.current = null
      setDraftConnection(null)
      setHoveredHandle(null)
      const target = handleAt(event)
      if (sameHandle(target, press.handle)
        && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_THRESHOLD) {
        activate(press.handle)
      } else if (target) {
        join(press.handle, target)
      } else {
        setActive(null)
      }
    }

    const handlePointerCancel = (event: PointerEvent) => {
      stopNodeDrag(event.pointerId)
      if (handlePress.current?.pointerId === event.pointerId) cancelConnection()
    }

    const handleWindowBlur = () => {
      stopNodeDrag()
      cancelConnection()
    }

    document.addEventListener('pointermove', handlePointerMove)
    document.addEventListener('pointerup', handlePointerUp)
    document.addEventListener('pointercancel', handlePointerCancel)
    window.addEventListener('blur', handleWindowBlur)

    return () => {
      document.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('pointerup', handlePointerUp)
      document.removeEventListener('pointercancel', handlePointerCancel)
      window.removeEventListener('blur', handleWindowBlur)
    }
  }, [activate, cancelConnection, join, moveNode, toWorld, viewportRef])

  const handleNodePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    nodeId: string,
  ) => {
    if (event.button !== 0) {
      return
    }
    // Under the hand the press is the canvas's: it pans from the step.
    if (effectiveToolRef.current === 'pan') {
      return
    }

    const node = nodes.find((candidate) => candidate.id === nodeId)
    if (!node) {
      return
    }

    // The press bubbles on to the canvas: with the arrow its pan ignores
    // steps, and its long-press is how a step's own menu opens under a finger.
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // A synthetic pointer has no capture to take.
    }

    selectNode(nodeId)
    setIsDraggingNode(true)

    dragStateRef.current = {
      moved: false,
      nodeId,
      originX: node.x,
      originY: node.y,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
    }
  }

  const handleConnectionStart = (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    startHandleKind: 'input' | 'output',
    port?: string,
  ) => {
    event.stopPropagation()
    if (event.button !== 0 || handlePress.current) return
    event.preventDefault()

    const node = nodes.find((candidate) => candidate.id === nodeId)
    if (!node) {
      return
    }

    handlePress.current = {
      handle: { nodeId, kind: startHandleKind, port },
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
    const startAnchor =
      startHandleKind === 'input'
        ? getNodeInputAnchor(node)
        : getNodeOutputAnchor(node, port)
    const point = toWorld(event.clientX, event.clientY)

    setHoveredConnectionId(null)
    setHoveredHandle(null)
    setDraftConnection({
      color: nodeThemes[node.type].border,
      startHandleKind,
      startNodeId: nodeId,
      ...(port ? { startPort: port } : {}),
      startX: startAnchor.x,
      startY: startAnchor.y,
      x: point.x,
      y: point.y,
    })
  }

  const handleConnectionDelete = (connectionId: string) => {
    setConnections((currentConnections) =>
      currentConnections.filter((connection) => connection.id !== connectionId),
    )
    setHoveredConnectionId((currentHoveredConnectionId) =>
      currentHoveredConnectionId === connectionId ? null : currentHoveredConnectionId,
    )
  }

  return {
    dragStateRef,
    draftConnection,
    hoveredHandle,
    hoveredConnectionId,
    setHoveredConnectionId,
    isDraggingNode,
    connectionLayouts,
    invalidDraftTarget,
    handleNodePointerDown,
    handleConnectionStart,
    connectorSelection: { active, activate },
    handleConnectionDelete,
    selectNode, moveNode, connectNodes,
  }
}
